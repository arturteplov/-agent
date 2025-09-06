(() => {
  const els = {
    messages: document.getElementById('messages'),
    input: document.getElementById('input'),
    form: document.getElementById('composer'),
    send: document.getElementById('send'),
    provider: document.getElementById('provider'),
    apiKey: document.getElementById('apiKey'),
    rememberKey: document.getElementById('rememberKey'),
    model: document.getElementById('model'),
    systemPrompt: document.getElementById('systemPrompt'),
    toolCalc: document.getElementById('toolCalc'),
    toolWeb: document.getElementById('toolWeb'),
    toolMemory: document.getElementById('toolMemory'),
    maxSteps: document.getElementById('maxSteps'),
  };

  const LS = {
    key: 'agent.apiKey',
    remember: 'agent.remember',
    sys: 'agent.systemPrompt',
    provider: 'agent.provider',
    model: 'agent.model',
    tools: 'agent.tools',
    maxSteps: 'agent.maxSteps',
  };

  const DEFAULT_SYSTEM = 'You are an efficient, helpful agent. Use tools when helpful. Keep answers concise and accurate.';

  let messages = [];

  // Initialize UI state
  function init() {
    // Load saved settings
    try {
      els.provider.value = localStorage.getItem(LS.provider) || 'openai';
      els.model.value = localStorage.getItem(LS.model) || els.model.value;
      els.systemPrompt.value = localStorage.getItem(LS.sys) || DEFAULT_SYSTEM;
      els.rememberKey.checked = localStorage.getItem(LS.remember) === '1';
      const toolPrefs = JSON.parse(localStorage.getItem(LS.tools) || '{}');
      if (toolPrefs) {
        if ('calc' in toolPrefs) els.toolCalc.checked = !!toolPrefs.calc;
        if ('web' in toolPrefs) els.toolWeb.checked = !!toolPrefs.web;
        if ('mem' in toolPrefs) els.toolMemory.checked = !!toolPrefs.mem;
      }
      els.maxSteps.value = localStorage.getItem(LS.maxSteps) || els.maxSteps.value;
      if (els.rememberKey.checked) {
        const saved = localStorage.getItem(LS.key);
        if (saved) els.apiKey.value = saved;
      }
    } catch {}

    // Wire events
    els.form.addEventListener('submit', onSubmit);
    els.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        els.form.requestSubmit();
      }
    });

    // Persist settings
    els.provider.addEventListener('change', () => localStorage.setItem(LS.provider, els.provider.value));
    els.model.addEventListener('change', () => localStorage.setItem(LS.model, els.model.value));
    els.systemPrompt.addEventListener('change', () => localStorage.setItem(LS.sys, els.systemPrompt.value || ''));
    els.rememberKey.addEventListener('change', () => {
      localStorage.setItem(LS.remember, els.rememberKey.checked ? '1' : '0');
      if (!els.rememberKey.checked) localStorage.removeItem(LS.key);
      else if (els.apiKey.value) localStorage.setItem(LS.key, els.apiKey.value);
    });
    els.apiKey.addEventListener('change', () => {
      if (els.rememberKey.checked) localStorage.setItem(LS.key, els.apiKey.value);
    });
    const persistTools = () => localStorage.setItem(LS.tools, JSON.stringify({ calc: els.toolCalc.checked, web: els.toolWeb.checked, mem: els.toolMemory.checked }));
    els.toolCalc.addEventListener('change', persistTools);
    els.toolWeb.addEventListener('change', persistTools);
    els.toolMemory.addEventListener('change', persistTools);
    els.maxSteps.addEventListener('change', () => localStorage.setItem(LS.maxSteps, String(els.maxSteps.value)));

    // Seed system message logically
    resetConversation();
  }

  function resetConversation() {
    messages = [];
    const sys = (els.systemPrompt.value || DEFAULT_SYSTEM).trim();
    if (sys) messages.push({ role: 'system', content: sys });
    renderMessages();
  }

  async function onSubmit(e) {
    e.preventDefault();
    const text = els.input.value.trim();
    if (!text) return;
    appendMessage({ role: 'user', content: text });
    els.input.value = '';
    scrollToBottom();
    try {
      await runAgent();
    } catch (err) {
      appendMessage({ role: 'assistant', content: `Sorry, I hit an error: ${(err && err.message) || err}` });
    }
  }

  function renderMessages() {
    els.messages.innerHTML = '';
    for (const m of messages) addMessageEl(m);
  }

  function addMessageEl(m) {
    const wrap = document.createElement('div');
    wrap.className = `msg ${m.role}`;
    const role = document.createElement('div');
    role.className = 'role';
    role.textContent = m.role;
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.append(...renderContent(m.content));
    wrap.append(role, bubble);
    els.messages.appendChild(wrap);
  }

  function renderContent(content) {
    const nodes = [];
    const s = String(content ?? '');
    if (s.startsWith('```')) {
      const pre = document.createElement('pre');
      pre.className = 'code';
      pre.textContent = s.replace(/^```[a-zA-Z]*\n?/, '').replace(/```\s*$/, '');
      nodes.push(pre);
    } else {
      const p = document.createElement('div');
      p.textContent = s;
      nodes.push(p);
    }
    return nodes;
  }

  function appendMessage(m) {
    messages.push(m);
    addMessageEl(m);
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      els.messages.scrollTop = els.messages.scrollHeight;
    });
  }

  // Tools
  const TOOL_MEMORY_PREFIX = 'agent.mem.';
  const tools = {
    calculator: {
      name: 'calculator',
      description: 'Evaluate a basic arithmetic expression with + - * / % and parentheses.',
      parameters: {
        type: 'object',
        properties: { expression: { type: 'string', description: 'The arithmetic expression to evaluate.' } },
        required: ['expression']
      },
      exec: async ({ expression }) => {
        const cleaned = String(expression || '').replace(/[^0-9()+\-*/%.\s]/g, '');
        if (!cleaned.trim()) throw new Error('Empty expression');
        // Safe-ish eval: allow only numbers, operators, parentheses, dot, space
        // eslint-disable-next-line no-new-func
        const fn = new Function(`return (${cleaned})`);
        const result = fn();
        if (typeof result !== 'number' || !isFinite(result)) throw new Error('Non-numeric result');
        return String(result);
      }
    },
    web_fetch: {
      name: 'web_fetch',
      description: 'Fetch a public HTTPS URL and return text or JSON. Beware CORS.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'HTTPS URL to GET.' },
          accept: { type: 'string', enum: ['text', 'json'], description: 'How to parse the response. Default text.' }
        },
        required: ['url']
      },
      exec: async ({ url, accept = 'text' }) => {
        if (!/^https:\/\//i.test(url)) throw new Error('Only https:// URLs allowed');
        const res = await fetch(url, { method: 'GET' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (accept === 'json') {
          const j = await res.json();
          return JSON.stringify(j).slice(0, 4000);
        } else {
          const t = await res.text();
          return t.slice(0, 4000);
        }
      }
    },
    memory_write: {
      name: 'memory_write',
      description: 'Store a small note/value under a key for later in this browser.',
      parameters: {
        type: 'object',
        properties: { key: { type: 'string' }, value: { type: 'string' } },
        required: ['key', 'value']
      },
      exec: async ({ key, value }) => {
        localStorage.setItem(TOOL_MEMORY_PREFIX + key, String(value));
        return 'ok';
      }
    },
    memory_read: {
      name: 'memory_read',
      description: 'Read a previously stored value by key from this browser memory.',
      parameters: {
        type: 'object',
        properties: { key: { type: 'string' } },
        required: ['key']
      },
      exec: async ({ key }) => {
        const v = localStorage.getItem(TOOL_MEMORY_PREFIX + key);
        return v == null ? '' : String(v);
      }
    },
    memory_list: {
      name: 'memory_list',
      description: 'List all keys previously written via memory_write in this browser.',
      parameters: { type: 'object', properties: {}, required: [] },
      exec: async () => {
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(TOOL_MEMORY_PREFIX)) keys.push(k.replace(TOOL_MEMORY_PREFIX, ''));
        }
        return JSON.stringify(keys);
      }
    }
  };

  function enabledTools() {
    const list = [];
    if (els.toolCalc.checked) list.push('calculator');
    if (els.toolWeb.checked) list.push('web_fetch');
    if (els.toolMemory.checked) list.push('memory_write', 'memory_read', 'memory_list');
    return list.map((name) => tools[name]);
  }

  function openAIToolSpecs() {
    return enabledTools().map(t => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters }
    }));
  }

  async function runAgent() {
    const provider = els.provider.value;
    if (provider === 'openai') {
      const key = els.apiKey.value.trim();
      if (!key) {
        appendMessage({ role: 'assistant', content: 'Please provide an OpenAI API key (kept local in your browser if you enable Remember).' });
        return;
      }
      await runOpenAI(key);
    } else {
      await runLocalDemo();
    }
  }

  async function runOpenAI(apiKey) {
    const model = els.model.value.trim();
    const toolDefs = openAIToolSpecs();
    const maxSteps = Math.max(1, Math.min(8, parseInt(els.maxSteps.value || '3', 10)));

    // Copy messages for the roundtrip (we will append tool results to this copy per step)
    let working = messages.map(m => ({ ...m }));
    let step = 0;
    let finalEmitted = false;

    while (step < maxSteps) {
      step++;
      const thinking = { role: 'assistant', content: `Thinking... (step ${step})` };
      appendMessage(thinking);
      scrollToBottom();

      const body = {
        model,
        messages: working,
        temperature: 0.2,
        tools: toolDefs,
        tool_choice: 'auto',
      };

      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify(body)
      });

      if (!res.ok) {
        thinking.content = `OpenAI error: HTTP ${res.status} — ${await res.text()}`;
        return;
      }
      const data = await res.json();
      // Replace the temporary thinking message with the actual assistant output or tool call status
      els.messages.lastElementChild.remove();

      const choice = data.choices?.[0];
      const msg = choice?.message;
      if (!msg) {
        appendMessage({ role: 'assistant', content: 'No response from model.' });
        return;
      }

      // If tool calls, execute each and continue
      if (msg.tool_calls && msg.tool_calls.length) {
        // Show summarized tool plan without revealing hidden chain-of-thought
        appendMessage({ role: 'assistant', content: `Using ${msg.tool_calls.length} tool(s) to help answer...` });

        working.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });

        for (const tc of msg.tool_calls) {
          const name = tc.function?.name;
          let args = {};
          try { args = JSON.parse(tc.function?.arguments || '{}'); } catch {}
          const impl = tools[name];
          let result = '';
          try {
            if (!impl) throw new Error(`Unknown tool: ${name}`);
            result = await impl.exec(args);
          } catch (err) {
            result = `ERROR: ${(err && err.message) || String(err)}`;
          }
          const toolMsg = { role: 'tool', tool_call_id: tc.id, name, content: String(result) };
          working.push(toolMsg);
          // Render compact tool output for the user
          appendMessage({ role: 'tool', content: `${name} → ${String(result).slice(0, 800)}` });
        }
        continue; // Next step: send back to model with tool outputs
      }

      // No tool calls → final answer this turn
      finalEmitted = true;
      working.push({ role: 'assistant', content: msg.content || '' });
      appendMessage({ role: 'assistant', content: msg.content || '' });
      break;
    }

    // Commit the working messages back
    messages = working;
    if (!finalEmitted) {
      appendMessage({ role: 'assistant', content: 'Stopped due to max tool steps. You can ask me to continue.' });
    }
  }

  // Local demo provider: simple echoes + calculator extraction for quick testing without API
  async function runLocalDemo() {
    const text = messages[messages.length - 1]?.content || '';
    // Try to detect a simple math expression within backticks or following 'calc'
    const m = text.match(/calc[^0-9\(]*([0-9+\-*/%.()\s]{3,})/i) || text.match(/`([0-9+\-*/%.()\s]{3,})`/);
    if (m) {
      try {
        const result = await tools.calculator.exec({ expression: m[1] });
        appendMessage({ role: 'assistant', content: `Result: ${result}` });
        return;
      } catch (e) {}
    }
    appendMessage({ role: 'assistant', content: 'Local demo: I can echo and do simple math if you prefix with "calc". For full agentic tools, switch Provider to OpenAI and add your API key.' });
  }

  // Boot
  init();
})();

