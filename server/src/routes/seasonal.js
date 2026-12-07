const router = require('express').Router();
const ctrl   = require('../controllers/seasonalController');
const { authenticate, requireOwner } = require('../middleware/auth');

router.use(authenticate);
router.get('/analysis/:year',   ctrl.analysis);
router.get('/config/:year',     ctrl.getConfig);
router.put('/config',           requireOwner, ctrl.updateConfig);

module.exports = router;
