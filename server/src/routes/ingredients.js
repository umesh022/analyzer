const router = require('express').Router();
const ctrl   = require('../controllers/ingredientController');
const { authenticate } = require('../middleware/auth');

router.use(authenticate);
router.get('/',            ctrl.list);
router.get('/low-stock',   ctrl.lowStock);
router.get('/:id',         ctrl.get);
router.post('/',           ctrl.create);
router.put('/:id',         ctrl.update);
router.post('/purchase',   ctrl.addPurchase);
router.get('/:id/purchases', ctrl.getPurchases);

module.exports = router;
