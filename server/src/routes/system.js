'use strict';
/**
 * routes/system.js
 * Mounts operational / diagnostic endpoints under /api/system.
 *
 * Authentication:
 *  - schema-check requires a valid JWT token AND owner role.
 *    It queries the pg_catalog directly and returns DDL — owner only.
 *
 * Endpoints:
 *  GET /api/system/schema-check   — verify required tables + generate migrations
 */

const router             = require('express').Router();
const { authenticate,
        requireOwner }   = require('../middleware/auth');
const systemCtrl         = require('../controllers/systemController');

// Owner-only: returns pg_catalog data and DDL migration SQL
router.get(
  '/schema-check',
  authenticate,
  requireOwner,
  systemCtrl.schemaCheck,
);

module.exports = router;
