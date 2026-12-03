// Cloudflare Worker entry: /api/* runs the Vercel-style handlers in api/; everything else is the
// built Vite app in dist/ (single-page app, so unknown paths fall back to index.html).
import { makeRouter } from './vercel-adapter.js';
import * as api_categories from '../api/categories.js';
import * as api_library from '../api/library.js';
import * as api_locations from '../api/locations.js';
import * as api_map from '../api/map.js';
import * as api_ndc from '../api/ndc.js';
import * as api_pending from '../api/pending.js';
import * as api_quickscan from '../api/quickscan.js';
import * as api_scan from '../api/scan.js';
import * as api_settings from '../api/settings.js';
import * as api_spreadsheet from '../api/spreadsheet.js';
import * as api_stock from '../api/stock.js';
import * as api_templates from '../api/templates.js';

const route = makeRouter({
  '/api/categories': api_categories,
  '/api/library': api_library,
  '/api/locations': api_locations,
  '/api/map': api_map,
  '/api/ndc': api_ndc,
  '/api/pending': api_pending,
  '/api/quickscan': api_quickscan,
  '/api/scan': api_scan,
  '/api/settings': api_settings,
  '/api/spreadsheet': api_spreadsheet,
  '/api/stock': api_stock,
  '/api/templates': api_templates,
});

export default {
  async fetch(request, env) {
    const res = await route(request);
    if (res) return res;
    if (new URL(request.url).pathname.startsWith('/api/')) return new Response('Not Found', { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
