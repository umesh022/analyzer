const router = require('express').Router();
const ctrl   = require('../controllers/priceController');
const { authenticate } = require('../middleware/auth');

router.use(authenticate);
router.get('/recommendations',       ctrl.recommendations);
router.get('/analysis/:productId',   ctrl.productAnalysis);

module.exports = router;
