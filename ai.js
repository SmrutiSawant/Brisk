// ai.js — Main-process AI Assistant manager.
//
// Handles provider configuration, secure API key storage (via Electron's
// safeStorage when available), and streaming chat completions across Ollama
// (local), OpenAI / OpenAI-compatible, Anthropic, and Google Gemini APIs.
//
// All network requests happen here in the main process so the renderer's strict
// `connect-src 'none'` CSP remains intact and API keys never leave main.

const fs = require('fs');
const path = require('path');
const { safeStorage } = require('electron');

const VALID_PROVIDERS = ['ollama', 'openai', 'anthropic', 'gemini', 'custom'];

const PROVIDER_DEFAULTS = {
  ollama: {
    baseUrl: 'http://localhost:11434',
    model: 'llama3.2',
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-3-5-sonnet-latest',
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
  },
  custom: {
    baseUrl: 'http://localhost:1234/v1',
    model: 'local-model',
  },
};

const DEFAULT_SYSTEM_PROMPT =
  'You are Brisk AI, a concise, helpful assistant built into the Brisk web browser. ' +
  'When page content is provided, ground your answers in it and be clear if something is not in the page.';

function isValidBaseUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 500) return false;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:') return true;
    // Allow plain http only for local/private loopback endpoints (e.g. Ollama, LM Studio)
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function makeKeyHint(key) {
  if (!key || typeof key !== 'string') return '';
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

function createAiManager({ userDataPath, notify }) {
  const configPath = path.join(userDataPath, 'ai-config.json');
  const activeRequests = new Map(); // requestId -> AbortController

  let config = {
    provider: 'ollama',
    baseUrl: PROVIDER_DEFAULTS.ollama.baseUrl,
    model: PROVIDER_DEFAULTS.ollama.model,
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    includePageContext: true,
    apiKey: '',
  };

  function encryptKey(plain) {
    if (!plain) return { apiKeyEncrypted: '', apiKeyPlain: '' };
    try {
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        return {
          apiKeyEncrypted: safeStorage.encryptString(plain).toString('base64'),
          apiKeyPlain: '',
        };
      }
    } catch {
      // Fallback below if OS keyring is unavailable
    }
    return { apiKeyEncrypted: '', apiKeyPlain: plain };
  }

  function decryptKey(raw) {
    if (!raw || typeof raw !== 'object') return '';
    if (typeof raw.apiKeyEncrypted === 'string' && raw.apiKeyEncrypted) {
      try {
        if (safeStorage && safeStorage.isEncryptionAvailable()) {
          return safeStorage.decryptString(Buffer.from(raw.apiKeyEncrypted, 'base64'));
        }
      } catch {
        return '';
      }
    }
    if (typeof raw.apiKeyPlain === 'string') return raw.apiKeyPlain;
    return '';
  }

  function loadConfig() {
    try {
      if (!fs.existsSync(configPath)) return;
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (!raw || typeof raw !== 'object') return;

      const provider = VALID_PROVIDERS.includes(raw.provider) ? raw.provider : 'ollama';
      const defaults = PROVIDER_DEFAULTS[provider];
      config = {
        provider,
        baseUrl: isValidBaseUrl(raw.baseUrl) ? raw.baseUrl.trim().replace(/\/+$/, '') : defaults.baseUrl,
        model: typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim().slice(0, 200) : defaults.model,
        systemPrompt:
          typeof raw.systemPrompt === 'string' && raw.systemPrompt.trim()
            ? raw.systemPrompt.slice(0, 4000)
            : DEFAULT_SYSTEM_PROMPT,
        includePageContext: typeof raw.includePageContext === 'boolean' ? raw.includePageContext : true,
        apiKey: decryptKey(raw),
      };
    } catch (err) {
      console.error('Failed to load AI config:', err.message);
    }
  }

  function persistConfig() {
    try {
      const { apiKeyEncrypted, apiKeyPlain } = encryptKey(config.apiKey);
      const payload = {
        provider: config.provider,
        baseUrl: config.baseUrl,
        model: config.model,
        systemPrompt: config.systemPrompt,
        includePageContext: config.includePageContext,
        apiKeyEncrypted,
        ...(apiKeyPlain ? { apiKeyPlain } : {}),
      };
      fs.writeFileSync(configPath, JSON.stringify(payload, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed to save AI config:', err.message);
    }
  }

  function getPublicConfig() {
    return {
      provider: config.provider,
      baseUrl: config.baseUrl,
      model: config.model,
      systemPrompt: config.systemPrompt,
      includePageContext: config.includePageContext,
      hasApiKey: Boolean(config.apiKey),
      apiKeyHint: makeKeyHint(config.apiKey),
      defaults: PROVIDER_DEFAULTS,
    };
  }

  function saveConfig(patch) {
    if (!patch || typeof patch !== 'object') return getPublicConfig();

    if (typeof patch.provider === 'string' && VALID_PROVIDERS.includes(patch.provider)) {
      config.provider = patch.provider;
    }

    const defaults = PROVIDER_DEFAULTS[config.provider];
    if (typeof patch.baseUrl === 'string') {
      const cleaned = patch.baseUrl.trim().replace(/\/+$/, '');
      if (isValidBaseUrl(cleaned)) {
        config.baseUrl = cleaned;
      } else if (!cleaned) {
        config.baseUrl = defaults.baseUrl;
      }
    }

    if (typeof patch.model === 'string') {
      const m = patch.model.trim().slice(0, 200);
      config.model = m || defaults.model;
    }

    if (typeof patch.systemPrompt === 'string') {
      const sp = patch.systemPrompt.trim().slice(0, 4000);
      config.systemPrompt = sp || DEFAULT_SYSTEM_PROMPT;
    }

    if (typeof patch.includePageContext === 'boolean') {
      config.includePageContext = patch.includePageContext;
    }

    // Only update apiKey when explicitly provided (empty string clears if clearApiKey is true)
    if (patch.clearApiKey === true) {
      config.apiKey = '';
    } else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
      config.apiKey = patch.apiKey.trim().slice(0, 500);
    }

    persistConfig();
    return getPublicConfig();
  }

  function buildSystemInstruction(pageContext) {
    const parts = [config.systemPrompt || DEFAULT_SYSTEM_PROMPT];
    if (pageContext && typeof pageContext === 'object') {
      const lines = ['\n--- Active Browser Page Context ---'];
      if (pageContext.title) lines.push(`Title: ${String(pageContext.title).slice(0, 300)}`);
      if (pageContext.url) lines.push(`URL: ${String(pageContext.url).slice(0, 500)}`);
      if (pageContext.selection) {
        lines.push(`Selected text:\n"""\n${String(pageContext.selection).slice(0, 4000)}\n"""`);
      }
      if (pageContext.text) {
        lines.push(`Page content:\n"""\n${String(pageContext.text).slice(0, 14000)}\n"""`);
      }
      parts.push(lines.join('\n'));
    }
    return parts.join('\n');
  }

  function sanitizeMessages(messages) {
    if (!Array.isArray(messages)) return [];
    return messages
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-24)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 20000) }));
  }

  async function readSseStream(body, onData) {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        onData(line);
      }
    }
    if (buffer.trim()) onData(buffer.trim());
  }

  async function streamOllama(requestId, messages, systemInstruction, signal) {
    const url = `${config.baseUrl}/api/chat`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        stream: true,
        messages: [{ role: 'system', content: systemInstruction }, ...messages],
      }),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Ollama error (${res.status}): ${errText.slice(0, 240) || res.statusText}`);
    }

    await readSseStream(res.body, (line) => {
      try {
        const json = JSON.parse(line);
        if (json.error) throw new Error(json.error);
        if (json.message && typeof json.message.content === 'string' && json.message.content) {
          notify('ai-stream-chunk', { requestId, delta: json.message.content });
        }
      } catch (e) {
        if (e.message && !e.message.includes('JSON')) throw e;
      }
    });
  }

  async function streamOpenAiCompatible(requestId, messages, systemInstruction, signal) {
    if (config.provider === 'openai' && !config.apiKey) {
      throw new Error('OpenAI API key is not configured. Open AI Settings to add your key.');
    }

    const url = `${config.baseUrl}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model,
        stream: true,
        messages: [{ role: 'system', content: systemInstruction }, ...messages],
      }),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`API error (${res.status}): ${errText.slice(0, 240) || res.statusText}`);
    }

    await readSseStream(res.body, (line) => {
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') return;
      try {
        const json = JSON.parse(data);
        const delta = json.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta) {
          notify('ai-stream-chunk', { requestId, delta });
        }
      } catch {
        // Ignore malformed SSE keepalive frames
      }
    });
  }

  async function streamAnthropic(requestId, messages, systemInstruction, signal) {
    if (!config.apiKey) {
      throw new Error('Anthropic API key is not configured. Open AI Settings to add your key.');
    }

    const url = `${config.baseUrl}/messages`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 4096,
        stream: true,
        system: systemInstruction,
        messages,
      }),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Anthropic error (${res.status}): ${errText.slice(0, 240) || res.statusText}`);
    }

    await readSseStream(res.body, (line) => {
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data) return;
      try {
        const json = JSON.parse(data);
        if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta' && json.delta.text) {
          notify('ai-stream-chunk', { requestId, delta: json.delta.text });
        }
      } catch {
        // Ignore non-JSON frames
      }
    });
  }

  async function streamGemini(requestId, messages, systemInstruction, signal) {
    if (!config.apiKey) {
      throw new Error('Google Gemini API key is not configured. Open AI Settings to add your key.');
    }

    const modelPath = config.model.startsWith('models/') ? config.model : `models/${config.model}`;
    const url = `${config.baseUrl}/${modelPath}:streamGenerateContent?alt=sse&key=${encodeURIComponent(config.apiKey)}`;

    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents,
      }),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini error (${res.status}): ${errText.slice(0, 240) || res.statusText}`);
    }

    await readSseStream(res.body, (line) => {
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data) return;
      try {
        const json = JSON.parse(data);
        const parts = json.candidates?.[0]?.content?.parts;
        if (Array.isArray(parts)) {
          for (const part of parts) {
            if (typeof part.text === 'string' && part.text) {
              notify('ai-stream-chunk', { requestId, delta: part.text });
            }
          }
        }
      } catch {
        // Ignore partial frames
      }
    });
  }

  async function sendMessage({ requestId, messages, pageContext }) {
    if (typeof requestId !== 'string' || !requestId) {
      return { ok: false, error: 'Missing requestId' };
    }

    const cleanMessages = sanitizeMessages(messages);
    if (cleanMessages.length === 0) {
      return { ok: false, error: 'Empty message' };
    }

    const controller = new AbortController();
    activeRequests.set(requestId, controller);
    const systemInstruction = buildSystemInstruction(pageContext);

    // Run streaming asynchronously so IPC returns immediately with { ok: true }
    (async () => {
      try {
        if (config.provider === 'ollama') {
          await streamOllama(requestId, cleanMessages, systemInstruction, controller.signal);
        } else if (config.provider === 'anthropic') {
          await streamAnthropic(requestId, cleanMessages, systemInstruction, controller.signal);
        } else if (config.provider === 'gemini') {
          await streamGemini(requestId, cleanMessages, systemInstruction, controller.signal);
        } else {
          await streamOpenAiCompatible(requestId, cleanMessages, systemInstruction, controller.signal);
        }
        notify('ai-stream-done', { requestId });
      } catch (err) {
        if (err.name === 'AbortError') {
          notify('ai-stream-done', { requestId, aborted: true });
        } else {
          notify('ai-stream-error', {
            requestId,
            error: err.message || 'Request failed',
          });
        }
      } finally {
        activeRequests.delete(requestId);
      }
    })();

    return { ok: true };
  }

  function abortRequest(requestId) {
    const controller = activeRequests.get(requestId);
    if (controller) {
      controller.abort();
      activeRequests.delete(requestId);
      return true;
    }
    return false;
  }

  async function listModels() {
    try {
      if (config.provider === 'ollama') {
        const res = await fetch(`${config.baseUrl}/api/tags`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const models = Array.isArray(data.models) ? data.models.map((m) => m.name).filter(Boolean) : [];
        return { ok: true, models };
      }
      if (config.provider === 'openai' || config.provider === 'custom') {
        const headers = {};
        if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
        const res = await fetch(`${config.baseUrl}/models`, { headers });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const models = Array.isArray(data.data) ? data.data.map((m) => m.id).filter(Boolean).slice(0, 50) : [];
        return { ok: true, models };
      }
      if (config.provider === 'gemini') {
        return {
          ok: true,
          models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
        };
      }
      if (config.provider === 'anthropic') {
        return {
          ok: true,
          models: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest'],
        };
      }
    } catch (err) {
      return { ok: false, models: [], error: err.message };
    }
    return { ok: true, models: [] };
  }

  async function testConnection() {
    try {
      if (config.provider === 'ollama') {
        const res = await fetch(`${config.baseUrl}/api/tags`);
        if (!res.ok) throw new Error(`Ollama returned HTTP ${res.status}`);
        const data = await res.json();
        const count = Array.isArray(data.models) ? data.models.length : 0;
        return { ok: true, message: `Connected to Ollama (${count} local model${count === 1 ? '' : 's'} found)` };
      }
      if (config.provider === 'gemini') {
        if (!config.apiKey) return { ok: false, message: 'Missing Gemini API key' };
        const res = await fetch(`${config.baseUrl}/models?key=${encodeURIComponent(config.apiKey)}`);
        if (!res.ok) throw new Error(`Gemini returned HTTP ${res.status}`);
        return { ok: true, message: 'Connected to Google Gemini API' };
      }
      if (config.provider === 'anthropic') {
        if (!config.apiKey) return { ok: false, message: 'Missing Anthropic API key' };
        return { ok: true, message: 'Anthropic API key saved (ready to chat)' };
      }
      // OpenAI / Custom
      const headers = {};
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
      const res = await fetch(`${config.baseUrl}/models`, { headers });
      if (!res.ok) throw new Error(`Endpoint returned HTTP ${res.status}`);
      return { ok: true, message: `Connected to ${config.baseUrl}` };
    } catch (err) {
      return {
        ok: false,
        message:
          config.provider === 'ollama'
            ? `Cannot reach Ollama at ${config.baseUrl}. Is Ollama running?`
            : `Connection failed: ${err.message}`,
      };
    }
  }

  loadConfig();

  return {
    getPublicConfig,
    saveConfig,
    sendMessage,
    abortRequest,
    listModels,
    testConnection,
  };
}

module.exports = { createAiManager };
