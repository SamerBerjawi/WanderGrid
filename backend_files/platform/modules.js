'use strict';
// Optional modules (WG-01, decision D-20): Moves, Trip Studio and Map can be turned off for the workspace by an admin
// (workspace settings `modules.disabled`). While one is off, changes to its routes are refused for everyone, sessions
// and API tokens alike; reading stays allowed and nothing is deleted, so turning it back on brings everything back.
// Members may also hide a module from their own menu; that is a preference in their browser and changes nothing here.
const coreModule = import('./apiCore.mjs');

function createModules({ readWorkspaceSettings, sendError }) {
    // Settings are read on each change request to a module's routes only (reads never consult them).
    async function moduleGuard(req, res, next) {
        try {
            const { moduleForWrite, isModuleEnabled, MODULES } = await coreModule;
            const id = moduleForWrite(req.method, req.baseUrl + req.path);
            if (!id) return next();
            if (isModuleEnabled(await readWorkspaceSettings(), id)) return next();
            const label = MODULES.find(m => m.id === id).label;
            res.status(403).json({ error: `${label} is turned off for this workspace`, module: id });
        } catch (err) {
            sendError(res, err, 503, 'Unable to check the workspace modules');
        }
    }

    const moduleEnabled = async (id) => (await coreModule).isModuleEnabled(await readWorkspaceSettings(), id);

    /** Problem with the `modules` field of a settings body, or null (fields left out are fine). */
    const settingsProblem = async (body) => (await coreModule).modulesProblem(body ? body.modules : undefined);

    return { moduleGuard, moduleEnabled, settingsProblem };
}

module.exports = { createModules };
