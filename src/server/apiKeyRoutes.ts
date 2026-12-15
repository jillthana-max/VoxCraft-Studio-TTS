/**
 * /api/keys — personal API key management for signed-in users (BL-030, spec §5.7).
 * Mounted after the /api auth gate; only Google-signed-in sessions may access this router.
 */
import express from 'express';
import type { ApiKeyStore } from './apiKeyStore.ts';
import { KeyInputError } from './apiKeyStore.ts';
import type { StudioRole } from './authGuard.ts';
import { asyncRoute } from './processGuards.ts';

type AuthUser = { uid: string; email: string; role: StudioRole };

export function createApiKeyRouter(deps: { keys: ApiKeyStore; getMcpUrl?: (req: express.Request) => string }) {
  const router = express.Router({ caseSensitive: true });
  const me = (res: express.Response) => res.locals.authUser as AuthUser;

  router.get('/', asyncRoute(async (req, res) => {
    const u = me(res);
    const keys = await deps.keys.listPersonalKeys(u.uid);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      keys,
      mcpUrl: deps.getMcpUrl ? deps.getMcpUrl(req) : `${req.protocol}://${req.get('host') || 'localhost:3000'}/mcp`,
    });
  }));

  router.post('/', asyncRoute(async (req, res) => {
    const u = me(res);
    const { name, dailyCreditLimit, naturalVoiceTags } = req.body ?? {};
    try {
      const created = await deps.keys.createPersonalKey({
        ownerUid: u.uid,
        ownerEmail: u.email,
        name,
        dailyCreditLimit,
        naturalVoiceTags,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json(created);
    } catch (err) {
      if (err instanceof KeyInputError) {
        res.status(400).json({ code: 'BAD_INPUT', error: err.message });
        return;
      }
      throw err;
    }
  }));

  router.patch('/:id', asyncRoute(async (req, res) => {
    const u = me(res);
    try {
      const updated = await deps.keys.updatePersonalKeyTags(
        req.params.id,
        { uid: u.uid, isOwner: false },
        req.body?.naturalVoiceTags,
      );
      if (!updated) {
        res.status(404).json({ code: 'NOT_FOUND', error: 'API key not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ key: updated });
    } catch (err) {
      if (err instanceof KeyInputError) {
        res.status(400).json({ code: 'BAD_INPUT', error: err.message });
        return;
      }
      throw err;
    }
  }));

  router.delete('/:id', asyncRoute(async (req, res) => {
    const u = me(res);
    const revoked = await deps.keys.revokeKey(req.params.id, {
      uid: u.uid,
      isOwner: false,
      expectedKind: 'personal',
    });
    if (!revoked) {
      res.status(404).json({ code: 'NOT_FOUND', error: 'API key not found.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ revoked: true, id: req.params.id });
  }));

  return router;
}
