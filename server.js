const express = require('express');
const multer = require('multer');
const csvParser = require('csv-parser');
const { Readable } = require('stream');
const path = require('path');
const fs = require('fs');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(express.static('public'));
app.use(session({
  secret: 'mcq_grader_secret_key',
  resave: false,
  saveUninitialized: false
}));

// ---------- Data persistence ----------
const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const ANSWER_KEYS_FILE = path.join(DATA_DIR, 'answerKeys.json');

// Load saved data
let gradingHistory = []; // each entry: { id, timestamp, answerKeyName, stats, grades }
let answerKeys = [];     // each: { name, questions: [{qNum, correctAnswer, partialCredits?}] }

function loadData() {
  try {
    if (fs.existsSync(HISTORY_FILE)) gradingHistory = JSON.parse(fs.readFileSync(HISTORY_FILE));
    if (fs.existsSync(ANSWER_KEYS_FILE)) answerKeys = JSON.parse(fs.readFileSync(ANSWER_KEYS_FILE));
    else answerKeys = [{ name: 'Default', questions: [{qNum:1,correctAnswer:'A'},{qNum:2,correctAnswer:'B'},{qNum:3,correctAnswer:'C'},{qNum:4,correctAnswer:'D'},{qNum:5,correctAnswer:'A'}] }];
  } catch(e) { console.error(e); }
}
function saveHistory() { fs.writeFileSync(HISTORY_FILE, JSON.stringify(gradingHistory, null, 2)); }
function saveAnswerKeys() { fs.writeFileSync(ANSWER_KEYS_FILE, JSON.stringify(answerKeys, null, 2)); }
loadData();

// Default admin credentials (change in production)
const ADMIN_USER = 'teacher';
const ADMIN_PASS_HASH = bcrypt.hashSync('admin123', 10);

// ---------- Helper: grade with partial credit ----------
function gradeStudent(studentAnswers, answerKeyQuestions) {
  let totalPoints = 0;
  let earnedPoints = 0;
  const details = [];
  for (let i = 0; i < answerKeyQuestions.length; i++) {
    const q = answerKeyQuestions[i];
    const studentAns = studentAnswers[i] || '';
    let points = 0;
    let maxPoints = 1; // default 1 point per question
    // Partial credit: if q.correctAnswer is an array of acceptable answers
    let correctAnsList = q.correctAnswer;
    if (!Array.isArray(correctAnsList)) correctAnsList = [correctAnsList];
    if (correctAnsList.includes(studentAns)) points = maxPoints;
    // optional: half credit for near miss? For simplicity, full or zero.
    earnedPoints += points;
    totalPoints += maxPoints;
    details.push({
      qNum: i+1,
      studentAnswer: studentAns || '(blank)',
      correctAnswer: correctAnsList.join('/'),
      isCorrect: points === maxPoints,
      pointsEarned: points,
      pointsPossible: maxPoints
    });
  }
  const score = earnedPoints;
  const total = totalPoints;
  const percentage = total > 0 ? (score / total) * 100 : 0;
  return { score, total, percentage, details };
}

// ---------- API: Login ----------
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  if (username === ADMIN_USER && bcrypt.compareSync(password, ADMIN_PASS_HASH)) {
    req.session.loggedIn = true;
    res.json({ success: true });
  } else {
    res.status(401).json({ success: false, error: 'Invalid credentials' });
  }
});
app.get('/api/logout', (req, res) => { req.session.destroy(); res.json({ success: true }); });
app.get('/api/check-auth', (req, res) => { res.json({ loggedIn: !!req.session.loggedIn }); });

// ---------- API: Answer Keys Management ----------
app.get('/api/answer-keys', (req, res) => {
  if (!req.session.loggedIn) return res.status(401).json({ error: 'Unauthorized' });
  res.json(answerKeys);
});
app.post('/api/answer-keys', (req, res) => {
  if (!req.session.loggedIn) return res.status(401).json({ error: 'Unauthorized' });
  const { name, questions } = req.body;
  if (!name || !questions) return res.status(400).json({ error: 'Name and questions required' });
  answerKeys.push({ name, questions });
  saveAnswerKeys();
  res.json({ success: true });
});
app.put('/api/answer-keys/:name', (req, res) => {
  if (!req.session.loggedIn) return res.status(401).json({ error: 'Unauthorized' });
  const { name } = req.params;
  const { questions } = req.body;
  const idx = answerKeys.findIndex(k => k.name === name);
  if (idx === -1) return res.status(404).json({ error: 'Key not found' });
  answerKeys[idx].questions = questions;
  saveAnswerKeys();
  res.json({ success: true });
});
app.delete('/api/answer-keys/:name', (req, res) => {
  if (!req.session.loggedIn) return res.status(401).json({ error: 'Unauthorized' });
  answerKeys = answerKeys.filter(k => k.name !== req.params.name);
  saveAnswerKeys();
  res.json({ success: true });
});

// ---------- API: Grading ----------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5*1024*1024 }, fileFilter: (req,file,cb) => file.originalname.endsWith('.csv') ? cb(null,true) : cb(new Error('Only CSV')) });

app.post('/api/upload', upload.single('mcqFile'), async (req, res) => {
  if (!req.session.loggedIn) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const { answerKeyName } = req.body;
    const selectedKey = answerKeys.find(k => k.name === answerKeyName);
    if (!selectedKey) return res.status(400).json({ error: 'Invalid answer key name' });
    const totalQuestions = selectedKey.questions.length;
    let students = await parseCSV(req.file.buffer, totalQuestions);
    const grades = students.map(s => {
      const { score, total, percentage, details } = gradeStudent(s.answers, selectedKey.questions);
      return { studentId: s.studentId, studentName: s.studentName, score, total, percentage: parseFloat(percentage.toFixed(2)), details };
    });
    const scores = grades.map(g => g.percentage);
    const stats = {
      totalStudents: grades.length,
      averageScore: parseFloat((scores.reduce((a,b)=>a+b,0)/scores.length).toFixed(2)),
      highestScore: parseFloat(Math.max(...scores).toFixed(2)),
      lowestScore: parseFloat(Math.min(...scores).toFixed(2)),
      passCount: grades.filter(g => g.percentage >= 60).length,
      passRate: parseFloat((grades.filter(g=>g.percentage>=60).length/grades.length*100).toFixed(1)),
      totalQuestions,
      questionStats: computeQuestionStats(grades, totalQuestions)
    };
    // Save to history
    const historyEntry = {
      id: Date.now(),
      timestamp: new Date().toISOString(),
      answerKeyName,
      stats,
      grades
    };
    gradingHistory.push(historyEntry);
    saveHistory();
    res.json({ success: true, grades, stats, answerKey: selectedKey.questions });
  } catch(err) { res.status(500).json({ error: err.message }); }
});

function parseCSV(buffer, expectedCols) {
  return new Promise((resolve, reject) => {
    const results = [];
    const stream = Readable.from(buffer.toString());
    stream.pipe(csvParser()).on('data', row => {
      const studentId = row.student_id || '';
      const studentName = row.student_name || '';
      const answerCols = Object.keys(row).filter(k => k !== 'student_id' && k !== 'student_name');
      if (answerCols.length !== expectedCols) reject(new Error(`Expected ${expectedCols} answer columns, got ${answerCols.length}`));
      const answers = answerCols.map(col => (row[col] || '').trim().toUpperCase());
      results.push({ studentId, studentName, answers });
    }).on('end', () => resolve(results)).on('error', reject);
  });
}

function computeQuestionStats(grades, totalQ) {
  const qStats = [];
  for (let q = 1; q <= totalQ; q++) {
    let correctCount = 0;
    grades.forEach(g => { if (g.details[q-1]?.isCorrect) correctCount++; });
    qStats.push({ qNum: q, correctCount, totalStudents: grades.length, percentCorrect: parseFloat((correctCount/grades.length*100).toFixed(1)) });
  }
  return qStats;
}

// ---------- API: History ----------
app.get('/api/history', (req, res) => {
  if (!req.session.loggedIn) return res.status(401).json({ error: 'Unauthorized' });
  res.json(gradingHistory.map(h => ({ id: h.id, timestamp: h.timestamp, answerKeyName: h.answerKeyName, stats: h.stats })));
});
app.get('/api/history/:id', (req, res) => {
  if (!req.session.loggedIn) return res.status(401).json({ error: 'Unauthorized' });
  const entry = gradingHistory.find(h => h.id == req.params.id);
  if (!entry) return res.status(404).json({ error: 'Not found' });
  res.json(entry);
});

// ---------- API: Email results (configure SMTP in .env) ----------
const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com', // or your SMTP
  port: 587,
  secure: false,
  auth: { user: 'your_email@gmail.com', pass: 'your_app_password' } // user must set
});
app.post('/api/send-results', async (req, res) => {
  if (!req.session.loggedIn) return res.status(401).json({ error: 'Unauthorized' });
  const { studentEmail, studentName, gradeData } = req.body; // gradeData includes details
  // In real use, you'd fetch from history. For brevity, we require full data.
  // Implementation: construct HTML email and send.
  try {
    await transporter.sendMail({
      from: '"MCQ Grader" <noreply@mcq.com>',
      to: studentEmail,
      subject: `Your MCQ Results - ${studentName}`,
      html: `<h3>Hello ${studentName}</h3><p>Your score: ${gradeData.score}/${gradeData.total} (${gradeData.percentage}%)</p><table border="1">${gradeData.details.map(d => `<tr><td>Q${d.qNum}</td><td>Your: ${d.studentAnswer}</td><td>Correct: ${d.correctAnswer}</td><td>${d.isCorrect ? '✓' : '✗'}</td></tr>`).join('')}</table>`
    });
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ---------- API: Student Portal (no auth needed) ----------
app.get('/api/student/:studentId', (req, res) => {
  const { studentId } = req.params;
  // find most recent grading session that contains this student
  for (let i = gradingHistory.length-1; i >= 0; i--) {
    const session = gradingHistory[i];
    const student = session.grades.find(g => g.studentId === studentId);
    if (student) {
      return res.json({ sessionTimestamp: session.timestamp, answerKeyName: session.answerKeyName, student });
    }
  }
  res.status(404).json({ error: 'No results found for this Student ID' });
});

app.listen(PORT, () => console.log(`Enhanced MCQ Grader running on http://localhost:${PORT}`));

