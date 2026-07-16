export default {
  async scheduled(controller, env, ctx) {
    const url = env.SPACE_URL || 'https://cavebeatindia-ux-vybb-builder.hf.space';

    try {
      const resp = await fetch(url + '/health', {
        signal: AbortSignal.timeout(30000),
        headers: { 'User-Agent': 'HF-KeepAlive/1.0' },
      });
      console.log(`[${resp.status}] ${url} at ${new Date().toISOString()}`);
    } catch (err) {
      console.error(`FAIL ${url}: ${err.message}`);
    }
  },

  async fetch(request, env, ctx) {
    return new Response('Vybb Builder Watchdog', { status: 200 });
  },
};
