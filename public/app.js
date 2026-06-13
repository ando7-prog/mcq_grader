// ==================== GLOBAL VARIABLES ====================
let currentAnswerKeyName = 'Default';
let allAnswerKeys = [];
let currentGrades = [];
let currentStats = null;
let currentPage = 1;
let currentHistoryEntryId = null; // for loading history

// ==================== HELPER FUNCTIONS ====================
async function apiCall(url, options = {}) {
  const res = await fetch(url, options);
  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(errorText || 'API call failed');
  }
  return res.json();
}

function showToast(msg, type = 'info') {
  const toast = document.createElement('div');
  toast.innerText = msg;
  toast.style.position = 'fixed';
  toast.style.bottom = '20px';
  toast.style.right = '20px';
  toast.style.backgroundColor = type === 'error' ? '#dc2626' : type === 'success' ? '#10b981' : '#3b82f6';
  toast.style.color = 'white';
  toast.style.padding = '0.8rem 1.2rem';
  toast.style.borderRadius = '2rem';
  toast.style.zIndex = '9999';
  toast.style.fontSize = '0.9rem';
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>]/g, function(m) {
    if (m === '&') return '&amp;';
    if (m === '<') return '&lt;';
    if (m === '>') return '&gt;';
    return m;
  });
}

// ==================== LOGIN ====================
const loginBtn = document.getElementById('loginBtn');
if (loginBtn) {
  loginBtn.onclick = async () => {
    const username = document.getElementById('username').value;
    const password = document.getElementById('password').value;
    try {
      const data = await apiCall('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      if (data.success) {
        document.getElementById('loginOverlay').style.display = 'none';
        document.getElementById('app').style.display = 'block';
        loadAnswerKeys();
        loadHistory();
      } else {
        showToast('Invalid credentials', 'error');
      }
    } catch (e) {
      showToast('Login error: ' + e.message, 'error');
    }
  };
}

document.getElementById('logoutBtn').onclick = async () => {
  await apiCall('/api/logout');
  location.reload();
};

// ==================== ANSWER KEY MANAGEMENT ====================
async function loadAnswerKeys() {
  try {
    allAnswerKeys = await apiCall('/api/answer-keys');
    const selector = document.getElementById('keySelector');
    if (!selector) return;
    selector.innerHTML = '';
    allAnswerKeys.forEach(key => {
      const option = document.createElement('option');
      option.value = key.name;
      option.textContent = key.name;
      selector.appendChild(option);
    });
    if (allAnswerKeys.length > 0) {
      currentAnswerKeyName = allAnswerKeys[0].name;
      selector.value = currentAnswerKeyName;
      loadKeyIntoEditor();
    }
    selector.onchange = () => {
      currentAnswerKeyName = selector.value;
      loadKeyIntoEditor();
    };
  } catch (e) {
    showToast('Failed to load answer keys: ' + e.message, 'error');
  }
}

function loadKeyIntoEditor() {
  const key = allAnswerKeys.find(k => k.name === currentAnswerKeyName);
  if (!key) return;
  const container = document.getElementById('questionsContainer');
  if (!container) return;
  container.innerHTML = '';
  key.questions.forEach((q, idx) => {
    const div = document.createElement('div');
    div.className = 'question-row';
    div.innerHTML = `
      <span class="question-label">Question ${q.qNum}</span>
      <select class="answer-select" data-qidx="${idx}">
        <option value="A" ${q.correctAnswer === 'A' ? 'selected' : ''}>A</option>
        <option value="B" ${q.correctAnswer === 'B' ? 'selected' : ''}>B</option>
        <option value="C" ${q.correctAnswer === 'C' ? 'selected' : ''}>C</option>
        <option value="D" ${q.correctAnswer === 'D' ? 'selected' : ''}>D</option>
      </select>
    `;
    container.appendChild(div);
  });
}

async function saveCurrentAnswerKey() {
  const selects = document.querySelectorAll('#questionsContainer .answer-select');
  const questions = Array.from(selects).map((sel, i) => ({
    qNum: i + 1,
    correctAnswer: sel.value
  }));
  try {
    await apiCall(`/api/answer-keys/${encodeURIComponent(currentAnswerKeyName)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ questions })
    });
    showToast('Answer key saved', 'success');
    loadAnswerKeys(); // refresh list
  } catch (e) {
    showToast('Save failed: ' + e.message, 'error');
  }
}

async function createNewKey() {
  const name = prompt('Enter new answer key name:');
  if (!name) return;
  const defaultQuestions = [{ qNum: 1, correctAnswer: 'A' }];
  try {
    await apiCall('/api/answer-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, questions: defaultQuestions })
    });
    showToast('New key created', 'success');
    loadAnswerKeys();
  } catch (e) {
    showToast('Failed to create key: ' + e.message, 'error');
  }
}

async function deleteCurrentKey() {
  if (allAnswerKeys.length <= 1) {
    showToast('Cannot delete the only answer key', 'error');
    return;
  }
  if (!confirm(`Delete key "${currentAnswerKeyName}"?`)) return;
  try {
    await apiCall(`/api/answer-keys/${encodeURIComponent(currentAnswerKeyName)}`, { method: 'DELETE' });
    showToast('Key deleted', 'success');
    loadAnswerKeys();
  } catch (e) {
    showToast('Delete failed: ' + e.message, 'error');
  }
}

function addQuestionToEditor() {
  const container = document.getElementById('questionsContainer');
  const currentQCount = document.querySelectorAll('#questionsContainer .question-row').length;
  const newQNum = currentQCount + 1;
  const div = document.createElement('div');
  div.className = 'question-row';
  div.innerHTML = `
    <span class="question-label">Question ${newQNum}</span>
    <select class="answer-select" data-qidx="${currentQCount}">
      <option value="A">A</option>
      <option value="B">B</option>
      <option value="C">C</option>
      <option value="D">D</option>
    </select>
  `;
  container.appendChild(div);
  // Auto-save after add? We'll let user click save.
}

function removeLastQuestionFromEditor() {
  const rows = document.querySelectorAll('#questionsContainer .question-row');
  if (rows.length <= 1) {
    showToast('At least one question required', 'warning');
    return;
  }
  rows[rows.length - 1].remove();
  // renumber
  const remainingRows = document.querySelectorAll('#questionsContainer .question-row');
  remainingRows.forEach((row, idx) => {
    const label = row.querySelector('.question-label');
    if (label) label.textContent = `Question ${idx + 1}`;
    const select = row.querySelector('.answer-select');
    if (select) select.setAttribute('data-qidx', idx);
  });
}

// Wire up answer key buttons
document.getElementById('saveKeyBtn').onclick = saveCurrentAnswerKey;
document.getElementById('newKeyBtn').onclick = createNewKey;
document.getElementById('deleteKeyBtn').onclick = deleteCurrentKey;
document.getElementById('addQuestionBtn').onclick = addQuestionToEditor;
document.getElementById('removeLastBtn').onclick = removeLastQuestionFromEditor;

// ==================== DOWNLOAD SAMPLE CSV ====================
function downloadSampleCSV() {
  // Get current questions count from editor or from current answer key
  const questionCount = document.querySelectorAll('#questionsContainer .question-row').length;
  if (questionCount === 0) {
    showToast('Please set at least one question first', 'error');
    return;
  }
  const headers = ['student_id', 'student_name', ...Array.from({ length: questionCount }, (_, i) => `Q${i+1}`)];
  const exampleRow = ['STU001', 'Sample Student', ...Array(questionCount).fill('A')];
  const csvContent = [headers.join(','), exampleRow.join(',')].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'mcq_sample_template.csv';
  a.click();
  URL.revokeObjectURL(url);
  showToast('Sample CSV downloaded', 'success');
}

document.getElementById('downloadSampleBtn').onclick = downloadSampleCSV;

// ==================== UPLOAD & GRADING ====================
let selectedFile = null;
const fileInput = document.getElementById('fileInput');
const browseBtn = document.getElementById('browseBtn');
const uploadArea = document.getElementById('uploadArea');
const gradeBtn = document.getElementById('gradeBtn');
const fileNameSpan = document.getElementById('fileName');
const progressDiv = document.getElementById('progressInfo');

browseBtn.onclick = () => fileInput.click();
uploadArea.onclick = () => fileInput.click();
fileInput.onchange = (e) => {
  if (e.target.files.length) {
    selectedFile = e.target.files[0];
    fileNameSpan.textContent = selectedFile.name;
    gradeBtn.disabled = false;
  } else {
    selectedFile = null;
    fileNameSpan.textContent = '';
    gradeBtn.disabled = true;
  }
};

gradeBtn.onclick = async () => {
  if (!selectedFile) {
    showToast('Please select a CSV file', 'warning');
    return;
  }
  const formData = new FormData();
  formData.append('mcqFile', selectedFile);
  formData.append('answerKeyName', currentAnswerKeyName);
  gradeBtn.disabled = true;
  progressDiv.style.display = 'flex';
  try {
    const response = await fetch('/api/upload', { method: 'POST', body: formData });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Grading failed');
    currentGrades = data.grades;
    currentStats = data.stats;
    displayStatsAndAnalytics();
    displayTable();
    document.getElementById('resultsSection').style.display = 'block';
    loadHistory(); // refresh history list
    showToast('Grading complete!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    gradeBtn.disabled = false;
    progressDiv.style.display = 'none';
  }
};

function displayStatsAndAnalytics() {
  if (!currentStats) return;
  const statsGrid = document.getElementById('statsGrid');
  statsGrid.innerHTML = `
    <div class="stat-card"><div class="stat-value">${currentStats.totalStudents}</div><div class="stat-label">Students</div></div>
    <div class="stat-card"><div class="stat-value">${currentStats.averageScore}%</div><div class="stat-label">Average</div></div>
    <div class="stat-card"><div class="stat-value">${currentStats.highestScore}%</div><div class="stat-label">Highest</div></div>
    <div class="stat-card"><div class="stat-value">${currentStats.lowestScore}%</div><div class="stat-label">Lowest</div></div>
    <div class="stat-card"><div class="stat-value">${currentStats.passRate}%</div><div class="stat-label">Pass Rate</div></div>
  `;
  const qaContainer = document.getElementById('questionAnalytics');
  if (currentStats.questionStats) {
    qaContainer.innerHTML = currentStats.questionStats.map(q => `
      <div class="analytics-card">
        <strong>Q${q.qNum}</strong><br>
        ${q.percentCorrect}% correct
      </div>
    `).join('');
  } else {
    qaContainer.innerHTML = '<p>No question analytics available</p>';
  }
}

function displayTable() {
  const tbody = document.getElementById('resultsBody');
  const searchTerm = document.getElementById('studentSearch').value.toLowerCase();
  let filtered = [...currentGrades];
  if (searchTerm) {
    filtered = filtered.filter(s => s.studentId.toLowerCase().includes(searchTerm) || s.studentName.toLowerCase().includes(searchTerm));
  }
  const rowsPerPage = 10;
  const totalPages = Math.ceil(filtered.length / rowsPerPage);
  const start = (currentPage - 1) * rowsPerPage;
  const paginated = filtered.slice(start, start + rowsPerPage);
  tbody.innerHTML = '';
  paginated.forEach(student => {
    const row = tbody.insertRow();
    row.insertCell(0).textContent = student.studentId;
    row.insertCell(1).textContent = student.studentName;
    row.insertCell(2).textContent = `${student.score}/${student.total}`;
    row.insertCell(3).innerHTML = `<strong>${student.percentage}%</strong>`;
    const detailsBtn = document.createElement('button');
    detailsBtn.className = 'feedback-btn';
    detailsBtn.innerHTML = '<i class="fas fa-eye"></i>';
    detailsBtn.onclick = () => showDetailedFeedback(student);
    const cell4 = row.insertCell(4);
    cell4.appendChild(detailsBtn);
    // Email column (placeholder)
    const cell5 = row.insertCell(5);
    cell5.innerHTML = `<input type="email" placeholder="student@email.com" class="email-input-small" id="email-${student.studentId}"><button class="send-email-btn" data-id="${student.studentId}"><i class="fas fa-paper-plane"></i></button>`;
  });
  // Pagination
  const paginationDiv = document.getElementById('pagination');
  paginationDiv.innerHTML = '';
  for (let i = 1; i <= totalPages; i++) {
    const btn = document.createElement('button');
    btn.textContent = i;
    btn.classList.add('page-btn');
    if (i === currentPage) btn.classList.add('active');
    btn.onclick = () => { currentPage = i; displayTable(); };
    paginationDiv.appendChild(btn);
  }
  // Attach email send handlers
  document.querySelectorAll('.send-email-btn').forEach(btn => {
    btn.onclick = async (e) => {
      const studentId = btn.dataset.id;
      const student = currentGrades.find(s => s.studentId === studentId);
      const emailInput = document.getElementById(`email-${studentId}`);
      const email = emailInput.value;
      if (!email) { showToast('Enter an email address', 'warning'); return; }
      // Send email via backend
      try {
        const res = await fetch('/api/send-results', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ studentEmail: email, studentName: student.studentName, gradeData: student })
        });
        if (res.ok) showToast(`Email sent to ${email}`, 'success');
        else showToast('Email failed', 'error');
      } catch (err) { showToast('Error sending email', 'error'); }
    };
  });
}

function showDetailedFeedback(student) {
  const modalBody = document.getElementById('modalBody');
  modalBody.innerHTML = `
    <div style="padding:1rem">
      <h4>${escapeHtml(student.studentName)} (${escapeHtml(student.studentId)})</h4>
      <p><strong>Score:</strong> ${student.score}/${student.total} (${student.percentage}%)</p>
      <table style="width:100%; border-collapse:collapse;">
        <thead><tr><th>Q#</th><th>Your Answer</th><th>Correct Answer</th><th>Result</th></tr></thead>
        <tbody>
          ${student.details.map(d => `
            <tr style="border-top:1px solid #ddd;">
              <td>${d.qNum}</td>
              <td>${escapeHtml(d.studentAnswer)}</td>
              <td>${d.correctAnswer}</td>
              <td style="color:${d.isCorrect ? 'green' : 'red'}">${d.isCorrect ? '✓' : '✗'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
  document.getElementById('feedbackModal').style.display = 'flex';
}

// Close modal
document.querySelector('.close').onclick = () => document.getElementById('feedbackModal').style.display = 'none';
window.onclick = (e) => { if (e.target === document.getElementById('feedbackModal')) document.getElementById('feedbackModal').style.display = 'none'; };

// ==================== HISTORY ====================
async function loadHistory() {
  try {
    const history = await apiCall('/api/history');
    const container = document.getElementById('historyList');
    if (!container) return;
    container.innerHTML = '';
    history.forEach(h => {
      const div = document.createElement('div');
      div.className = 'history-item';
      div.textContent = `${new Date(h.timestamp).toLocaleString()} - ${h.answerKeyName} (${h.stats.totalStudents} students)`;
      div.onclick = async () => {
        const full = await apiCall(`/api/history/${h.id}`);
        currentGrades = full.grades;
        currentStats = full.stats;
        displayStatsAndAnalytics();
        displayTable();
        document.getElementById('resultsSection').style.display = 'block';
        showToast('Loaded previous grading session', 'success');
      };
      container.appendChild(div);
    });
  } catch (e) {
    console.error('Load history error', e);
  }
}

// ==================== EXPORT CSV ====================
document.getElementById('exportCsvBtn').onclick = () => {
  if (!currentGrades.length) { showToast('No data to export', 'warning'); return; }
  let csvRows = [['Student ID', 'Name', 'Score', 'Total', 'Percentage']];
  currentGrades.forEach(g => {
    csvRows.push([g.studentId, g.studentName, `${g.score}/${g.total}`, g.percentage]);
  });
  const csvString = csvRows.map(row => row.join(',')).join('\n');
  const blob = new Blob([csvString], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mcq_grades_${new Date().toISOString().slice(0,19)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('CSV exported', 'success');
};

// PDF export (stub for now, but button exists)
document.getElementById('exportPdfBtn').onclick = () => {
  showToast('PDF export coming soon (use browser print)', 'info');
};

// Search listener
document.getElementById('studentSearch').addEventListener('input', () => {
  currentPage = 1;
  displayTable();
});

// ==================== INIT ====================
// Auto-check auth on page load
(async () => {
  try {
    const auth = await apiCall('/api/check-auth');
    if (auth.loggedIn) {
      document.getElementById('loginOverlay').style.display = 'none';
      document.getElementById('app').style.display = 'block';
      loadAnswerKeys();
      loadHistory();
    } else {
      document.getElementById('loginOverlay').style.display = 'flex';
      document.getElementById('app').style.display = 'none';
    }
  } catch(e) { console.error(e); }
})();


