// ── State ─────────────────────────────────────────────────────────────────────
let conversationHistory = [];
let isGenerating = false;
let selectedCodeType = "";
let companyContext = { zPrefix: "", sapSystem: "", codingStyle: "" };

// ── DOM refs ──────────────────────────────────────────────────────────────────
const messagesEl   = document.getElementById("messages");
const userInput    = document.getElementById("userInput");
const sendBtn      = document.getElementById("sendBtn");
const clearBtn     = document.getElementById("clearBtn");
const contextToggle = document.getElementById("contextToggle");
const contextBody  = document.getElementById("contextBody");
const contextArrow = document.getElementById("contextArrow");
const savedMsg     = document.getElementById("savedMsg");
const saveCtxBtn   = document.getElementById("saveContext");

// ── Company Context Panel Toggle ──────────────────────────────────────────────
contextToggle.addEventListener("click", () => {
  contextBody.classList.toggle("open");
  contextArrow.classList.toggle("open");
});

// ── Save Company Context ──────────────────────────────────────────────────────
saveCtxBtn.addEventListener("click", () => {
  companyContext = {
    zPrefix:     document.getElementById("zPrefix").value.trim(),
    sapSystem:   document.getElementById("sapSystem").value,
    codingStyle: document.getElementById("codingStyle").value,
  };
  savedMsg.classList.add("show");
  setTimeout(() => savedMsg.classList.remove("show"), 2000);
});

// ── Code Type Pills ───────────────────────────────────────────────────────────
document.querySelectorAll(".type-pill").forEach(pill => {
  pill.addEventListener("click", () => {
    document.querySelectorAll(".type-pill").forEach(p => p.classList.remove("active"));
    pill.classList.add("active");
    selectedCodeType = pill.dataset.type;
  });
});

// ── Quick Prompt Buttons ──────────────────────────────────────────────────────
document.querySelectorAll(".quick-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    if (isGenerating) return;
    userInput.value = btn.dataset.prompt;
    // Auto-select matching code type
    const btnType = btn.dataset.type || "";
    document.querySelectorAll(".type-pill").forEach(p => {
      p.classList.toggle("active", p.dataset.type === btnType);
    });
    selectedCodeType = btnType;
    autoResize();
    sendMessage();
  });
});

// ── Clear Chat ────────────────────────────────────────────────────────────────
clearBtn.addEventListener("click", () => {
  conversationHistory = [];
  messagesEl.innerHTML = `
    <div class="welcome">
      <div class="welcome-icon">⚡</div>
      <h3>What ABAP code do you need?</h3>
      <p>Describe in plain English — I'll generate clean, production-ready SAP ABAP code for you.</p>
      <div class="welcome-chips">
        <span class="chip">Reports</span><span class="chip">Function Modules</span>
        <span class="chip">CDS Views</span><span class="chip">OData Services</span>
        <span class="chip">ABAP Classes</span><span class="chip">SmartForms</span>
      </div>
    </div>`;
});

// ── Textarea auto-resize ──────────────────────────────────────────────────────
function autoResize() {
  userInput.style.height = "auto";
  userInput.style.height = Math.min(userInput.scrollHeight, 160) + "px";
}
userInput.addEventListener("input", autoResize);

// ── Enter to send ─────────────────────────────────────────────────────────────
userInput.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});
sendBtn.addEventListener("click", sendMessage);

// ── Send Message ──────────────────────────────────────────────────────────────
async function sendMessage() {
  const text = userInput.value.trim();
  if (!text || isGenerating) return;

  const welcome = messagesEl.querySelector(".welcome");
  if (welcome) welcome.remove();

  appendMessage("user", text);
  conversationHistory.push({ role: "user", content: text });

  userInput.value = "";
  userInput.style.height = "auto";

  const botMsgEl = appendTyping();
  isGenerating = true;
  sendBtn.disabled = true;

  try {
    const res = await fetch("/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message:        text,
        history:        conversationHistory.slice(0, -1),
        codeType:       selectedCodeType,
        companyContext: companyContext,
      }),
    });

    if (!res.ok) throw new Error("Server error");

    const reader  = res.body.getReader();
    const decoder = new TextDecoder();
    let fullText  = "";

    const bubble = botMsgEl.querySelector(".msg-bubble");
    bubble.innerHTML = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = decoder.decode(value).split("\n");
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6);
        if (data === "[DONE]") break;
        try {
          const parsed = JSON.parse(data);
          if (parsed.error) throw new Error(parsed.error);
          if (parsed.text) {
            fullText += parsed.text;
            bubble.innerHTML = renderMarkdown(fullText);
            messagesEl.scrollTop = messagesEl.scrollHeight;
          }
        } catch (_) {}
      }
    }

    addCodeActions(bubble);
    conversationHistory.push({ role: "assistant", content: fullText });

  } catch (err) {
    const bubble = botMsgEl.querySelector(".msg-bubble");
    bubble.innerHTML = `<span style="color:#f87171;">⚠️ Error: ${err.message}</span>`;
  }

  isGenerating = false;
  sendBtn.disabled = false;
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

// ── Append user message ───────────────────────────────────────────────────────
function appendMessage(role, text) {
  const el = document.createElement("div");
  el.className = `msg ${role}`;
  el.innerHTML = `
    <div class="msg-avatar">${role === "user" ? "👤" : "⚡"}</div>
    <div class="msg-bubble">${role === "user" ? escapeHtml(text) : renderMarkdown(text)}</div>`;
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

// ── Typing indicator ──────────────────────────────────────────────────────────
function appendTyping() {
  const el = document.createElement("div");
  el.className = "msg bot";
  el.innerHTML = `
    <div class="msg-avatar">⚡</div>
    <div class="msg-bubble"><div class="typing-dots"><span></span><span></span><span></span></div></div>`;
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return el;
}

// ── Markdown renderer ─────────────────────────────────────────────────────────
function renderMarkdown(text) {
  // Code blocks
  text = text.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const label   = lang || "code";
    const escaped = escapeHtml(code.trim());
    const encoded = encodeURIComponent(code.trim());
    return `<pre>
      <div class="code-header">
        <span class="code-lang">${label}</span>
        <div class="code-actions">
          <button class="download-btn" data-code="${encoded}" data-lang="${label}">⬇ Download</button>
          <button class="copy-btn" data-code="${encoded}">Copy</button>
        </div>
      </div>
      <code>${escaped}</code>
    </pre>`;
  });
  // Inline code
  text = text.replace(/`([^`]+)`/g, "<code>$1</code>");
  // Bold
  text = text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  // Headers
  text = text.replace(/^#{1,3} (.+)$/gm, "<h3>$1</h3>");
  // Lists
  text = text.replace(/^[\*\-] (.+)$/gm, "<li>$1</li>");
  text = text.replace(/(<li>.*<\/li>(\n|$))+/g, m => `<ul>${m}</ul>`);
  // Paragraphs
  text = text.split(/\n\n+/).map(p => {
    p = p.trim();
    if (!p || p.startsWith("<")) return p;
    return `<p>${p.replace(/\n/g, "<br>")}</p>`;
  }).join("");
  return text;
}

// ── Add Copy + Download buttons ───────────────────────────────────────────────
function addCodeActions(container) {
  // Copy
  container.querySelectorAll(".copy-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      navigator.clipboard.writeText(decodeURIComponent(btn.dataset.code)).then(() => {
        btn.textContent = "✓ Copied!";
        btn.classList.add("copied");
        setTimeout(() => { btn.textContent = "Copy"; btn.classList.remove("copied"); }, 2000);
      });
    });
  });

  // Download as .abap file
  container.querySelectorAll(".download-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const code = decodeURIComponent(btn.dataset.code);
      const lang = btn.dataset.lang || "abap";
      const ext  = lang === "abap" ? ".abap" : ".txt";
      const timestamp = new Date().toISOString().slice(0, 10);
      const filename  = `abap_code_${timestamp}${ext}`;
      const blob = new Blob([code], { type: "text/plain" });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href = url; a.download = filename; a.click();
      URL.revokeObjectURL(url);
    });
  });
}

// ── Escape HTML ───────────────────────────────────────────────────────────────
function escapeHtml(text) {
  return text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
