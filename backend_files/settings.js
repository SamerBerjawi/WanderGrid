'use strict';
// Workspace settings and the third-party secrets stored in them (SEC-010): GET/PUT /api/settings and the secret
// lookup the proxies use. Moved out of server.js unchanged (decision D-07).
module.exports = function registerSettingsRoutes(app, {
  requireAdmin, sendError, withTransaction, readWorkspaceSettings, modulesProblem = async () => null,
}) {
  // Settings (Singleton)
  // --- Workspace settings & third-party secrets (SEC-010) ---
  // Paid API keys are write-only for clients: GET returns a mask when a key is set, PUT keeps the
  // stored key when it receives the mask, and the /api/proxy/* routes inject keys server-side.
  // (The Brandfetch key is a public client identifier used in image URLs and stays readable.)
  const SECRET_SETTING_KEYS = ['aviationStackApiKey', 'aeroDataBoxApiKey', 'openAipApiKey', 'stravaClientSecret', 'tripadvisorApiKey', 'googlePlacesApiKey', 'geoapifyApiKey', 'ticketmasterApiKey', 'geminiApiKey'];
  const SECRET_MASK = '••••••••';
  const SECRET_ENV_FALLBACKS = {
      aviationStackApiKey: 'INTEGRATIONS_AVIATION_STACK_KEY',
      aeroDataBoxApiKey: 'INTEGRATIONS_AERO_DATA_BOX_KEY',
      openAipApiKey: 'INTEGRATIONS_OPEN_AIP_KEY',
      stravaClientSecret: 'INTEGRATIONS_STRAVA_CLIENT_SECRET',
      // Trip Studio live place details (phase 4, tripStudio/providers.js).
      tripadvisorApiKey: 'INTEGRATIONS_TRIPADVISOR_KEY',
      googlePlacesApiKey: 'INTEGRATIONS_GOOGLE_PLACES_KEY',
      // Trip Studio Tier-2 optional enrichers & grounded AI (phase 5).
      geoapifyApiKey: 'INTEGRATIONS_GEOAPIFY_KEY',
      ticketmasterApiKey: 'INTEGRATIONS_TICKETMASTER_KEY',
      geminiApiKey: 'INTEGRATIONS_GEMINI_KEY',
  };
  // Keys of integrations that were removed. Workspaces and backups made before may still carry them: they are
  // ignored, never sent to a client, and dropped the next time the settings are saved.
  const OBSOLETE_SETTING_KEYS = ['googleGeminiApiKey', 'cartoApiKey'];
  const dropObsoleteSettings = (obj) => {
      if (obj && typeof obj === 'object') for (const k of OBSOLETE_SETTING_KEYS) delete obj[k];
      return obj;
  };

  const maskSettings = (settings) => {
      const masked = dropObsoleteSettings({ ...settings });
      const configuredKeys = {};
      const keySources = {};
      for (const key of SECRET_SETTING_KEYS) {
          const hasKey = Boolean(settings[key] || process.env[SECRET_ENV_FALLBACKS[key]]);
          configuredKeys[key] = hasKey;
          // Where the key comes from: saved in the workspace, or provided by the host's environment.
          keySources[key] = settings[key] ? 'workspace' : hasKey ? 'env' : 'none';
          masked[key] = hasKey ? SECRET_MASK : '';
      }
      masked.configuredKeys = configuredKeys;
      masked.keySources = keySources;
      return masked;
  };

  // The Mapbox token for the 3D city map (Hike, Bike, Run). Only a public `pk.` token is accepted: it ends up in
  // the browser anyway, and a secret `sk.` token there could change the Mapbox account. Restrict it to this
  // host's URL in the Mapbox account. The host may set it in the environment instead.
  const MAPBOX_ENV = 'INTEGRATIONS_MAPBOX_TOKEN';
  const isPublicMapboxToken = (v) => /^pk\.[A-Za-z0-9_.-]{20,}$/.test(String(v || '').trim());
  const mapboxTokenError = (body) => {
      const v = body && body.mapboxAccessToken;
      if (v === undefined || v === null || String(v).trim() === '') return null;
      return isPublicMapboxToken(v) ? null : 'Use a public Mapbox token (it starts with pk.). Secret tokens (sk.) are refused.';
  };

  // The Strava app's client id (Hike, Bike, Run sync, strava.js) is a number; its secret is held like the keys above.
  const stravaClientIdError = (body) => {
      const v = body && body.stravaClientId;
      if (v === undefined || v === null || String(v).trim() === '') return null;
      return /^\d{1,12}$/.test(String(v).trim()) ? null : 'The Strava client id is a number (strava.com/settings/api).';
  };
  const settingsError = (body) => mapboxTokenError(body) || stravaClientIdError(body);

  let secretsCache = { value: null, expiresAt: 0 };
  const invalidateSecretsCache = () => { secretsCache = { value: null, expiresAt: 0 }; };
  async function workspaceSecret(key) {
      if (!secretsCache.value || secretsCache.expiresAt < Date.now()) {
          secretsCache = { value: await readWorkspaceSettings(), expiresAt: Date.now() + 30000 };
      }
      return String(secretsCache.value[key] || process.env[SECRET_ENV_FALLBACKS[key]] || '').trim();
  }

  app.get('/api/settings', async (req, res) => {
      try {
          res.json(maskSettings(await readWorkspaceSettings()));
      } catch (err) {
          sendError(res, err, 500, 'Failed to retrieve workspace settings');
      }
  });

  app.put('/api/settings', requireAdmin, async (req, res) => {
      try {
          const tokenError = settingsError(req.body) || await modulesProblem(req.body);
          if (tokenError) return res.status(400).json({ error: tokenError });
          const incoming = dropObsoleteSettings({ ...(req.body || {}) });
          delete incoming.configuredKeys;
          delete incoming.keySources;
          const saved = await withTransaction(async (client) => {
              const current = await readWorkspaceSettings(client);
              for (const key of SECRET_SETTING_KEYS) {
                  // The mask (or an absent field) means "unchanged"; an empty string clears the key.
                  if (incoming[key] === undefined || incoming[key] === SECRET_MASK) {
                      if (current[key]) incoming[key] = current[key]; else delete incoming[key];
                  }
              }
              await client.query(
                  `INSERT INTO settings (key, data) VALUES ('workspace', $1) ON CONFLICT (key) DO UPDATE SET data = $1`,
                  [JSON.stringify(incoming)]
              );
              return incoming;
          });
          invalidateSecretsCache();
          res.json(maskSettings(saved));
      } catch (err) {
          sendError(res, err, 500, 'Failed to update workspace settings');
      }
  });

  // Partial update: only the fields sent are changed, so two admins (or the sidebar theme toggle and the
  // Settings page) editing different fields can't silently undo each other (REL-005).
  app.patch('/api/settings', requireAdmin, async (req, res) => {
      try {
          const tokenError = settingsError(req.body) || await modulesProblem(req.body);
          if (tokenError) return res.status(400).json({ error: tokenError });
          const changes = dropObsoleteSettings({ ...(req.body || {}) });
          delete changes.configuredKeys;
          delete changes.keySources;
          for (const key of SECRET_SETTING_KEYS) if (changes[key] === SECRET_MASK) delete changes[key];
          const saved = await withTransaction(async (client) => {
              const merged = dropObsoleteSettings({ ...(await readWorkspaceSettings(client)), ...changes });
              await client.query(
                  `INSERT INTO settings (key, data) VALUES ('workspace', $1) ON CONFLICT (key) DO UPDATE SET data = $1`,
                  [JSON.stringify(merged)]
              );
              return merged;
          });
          invalidateSecretsCache();
          res.json(maskSettings(saved));
      } catch (err) {
          sendError(res, err, 500, 'Failed to update workspace settings');
      }
  });

  // Map configuration for any signed-in member: the Mapbox token (workspace setting, else the environment), or
  // null when there is none or it is not a public token.
  app.get('/api/map/config', async (req, res) => {
      try {
          const settings = await readWorkspaceSettings();
          const token = String(settings.mapboxAccessToken || process.env[MAPBOX_ENV] || '').trim();
          res.set('Cache-Control', 'private, no-store');
          res.json({ mapboxToken: isPublicMapboxToken(token) ? token : null, mapboxTokenSource: settings.mapboxAccessToken ? 'workspace' : process.env[MAPBOX_ENV] ? 'env' : 'none' });
      } catch (err) {
          sendError(res, err, 500, 'Failed to read the map configuration');
      }
  });

  return { SECRET_MASK, dropObsoleteSettings, invalidateSecretsCache, workspaceSecret };
};
