const express = require('express');
const cors = require('cors');
const { execSync, spawn } = require('child_process');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

const OPENCODE_URL = 'http://127.0.0.1:4096';
const HF_TOKEN = process.env.HF_TOKEN;
const PORT = 7860;

const REPOS = {
  vbWeb: path.join(__dirname, 'repos/vb-web'),
  vbBackend: path.join(__dirname, 'repos/vb-backend'),
};
const VAULT = path.join(__dirname, 'vault');

function buildPrompt(feature) {
  return `You are building a feature for Vybb, a voice-first dating app.

CONTEXT:
- Read the vault at ${VAULT} for project documentation
- Admin dashboard code: ${REPOS.vbWeb}/admin-dashboard (Next.js, TypeScript)
- Backend code: ${REPOS.vbBackend} (FastAPI, Python)

WORKFLOW:
1. Read relevant vault docs for context
2. Explore the codebase to understand existing patterns
3. Implement the feature following existing patterns
4. Run checks:
   - For vb-web: cd ${REPOS.vbWeb}/admin-dashboard && npm run lint && npm run type-check
   - For vb-backend: cd ${REPOS.vbBackend} && ruff check . && mypy app/
5. Fix any issues automatically
6. Git commit with descriptive message
7. Git push to main branch

RULES:
- Follow existing code patterns
- No new dependencies unless necessary
- No comments unless asked
- Never commit secrets (.env, keys, google-services.json, *.jks)
- Always run checks before committing

FEATURE REQUEST: ${feature}`;
}

// Health check
app.get('/health', async (req, res) => {
  try {
    const ocRes = await fetch(`${OPENCODE_URL}/global/health`);
    const ocData = await ocRes.json();
    res.json({ status: 'ok', opencode: ocData });
  } catch (err) {
    res.json({ status: 'starting', opencode: err.message });
  }
});

// Start a build
app.post('/api/build', async (req, res) => {
  try {
    const { feature } = req.body;
    if (!feature) {
      return res.status(400).json({ error: 'feature is required' });
    }

    // Create session
    const sessionRes = await fetch(`${OPENCODE_URL}/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: feature.slice(0, 100) }),
    });
    const session = await sessionRes.json();

    // Send prompt (async, don't block)
    fetch(`${OPENCODE_URL}/session/${session.id}/prompt_async`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        parts: [{ type: 'text', text: buildPrompt(feature) }],
      }),
    }).catch((err) => console.error('Prompt send failed:', err.message));

    res.json({ sessionId: session.id, status: 'started' });
  } catch (err) {
    console.error('Build start error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Stream build progress (SSE)
app.get('/api/build/stream/:id', async (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const sessionId = req.params.id;

  try {
    const ocStream = await fetch(`${OPENCODE_URL}/event`);

    let buffer = '';
    ocStream.body.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (line.startsWith('event:')) {
          const eventType = line.slice(6).trim();
          res.write(`event: ${eventType}\n`);
        } else if (line.startsWith('data:')) {
          const data = line.slice(5).trim();
          try {
            const parsed = JSON.parse(data);
            if (parsed.properties?.sessionID === sessionId || parsed.id === sessionId) {
              res.write(`data: ${data}\n\n`);
            }
          } catch {
            res.write(`data: ${data}\n\n`);
          }
        } else if (line === '') {
          res.write('\n');
        }
      }
    });

    ocStream.body.on('end', () => {
      res.write('event: complete\ndata: {"status":"done"}\n\n');
      res.end();
    });

    req.on('close', () => {
      ocStream.body.destroy();
    });
  } catch (err) {
    res.write(`event: error\ndata: ${JSON.stringify({ error: err.message })}\n\n`);
    res.end();
  }
});

// Get session status
app.get('/api/build/status/:id', async (req, res) => {
  try {
    const statusRes = await fetch(`${OPENCODE_URL}/session/${req.params.id}`);
    const status = await statusRes.json();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Abort a build
app.post('/api/build/abort/:id', async (req, res) => {
  try {
    await fetch(`${OPENCODE_URL}/session/${req.params.id}/abort`, {
      method: 'POST',
    });
    res.json({ status: 'aborted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Trigger HF Space rebuild
app.post('/api/rebuild', async (req, res) => {
  try {
    const { space } = req.body;
    const spaceId =
      space === 'admin'
        ? 'cavebeatindia-ux/vybb-admin'
        : 'cavebeatindia-ux/vybb-api';

    const restartRes = await fetch(
      `https://huggingface.co/api/spaces/${spaceId}/restart?factory=true`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${HF_TOKEN}` },
      }
    );

    res.json({ status: 'rebuilding', space: spaceId, ok: restartRes.ok });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Git status
app.get('/api/git/status', (req, res) => {
  try {
    const repo = req.query.repo || 'vb-web';
    const cwd = REPOS[repo.replace('-', '')] || REPOS.vbWeb;
    const status = execSync('git status --porcelain', { cwd }).toString();
    res.json({ status: status.trim() || 'clean' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Git commit + push
app.post('/api/git/commit', (req, res) => {
  try {
    const { message, repo } = req.body;
    const cwd = REPOS[repo?.replace('-', '')] || REPOS.vbWeb;
    execSync('git add -A', { cwd });
    execSync(`git commit -m "${message}" --allow-empty`, { cwd });
    execSync('git push origin main', { cwd });
    res.json({ status: 'pushed' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// List files
app.get('/api/files', (req, res) => {
  try {
    const dir = req.query.path || REPOS.vbWeb;
    const output = execSync(`find . -maxdepth 3 -not -path '*/node_modules/*' -not -path '*/.git/*' | head -100`, {
      cwd: dir,
    }).toString();
    res.json({ files: output.trim().split('\n') });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Builder server running on port ${PORT}`);
});
