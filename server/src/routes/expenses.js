const router = require('express').Router();
const ctrl   = require('../controllers/expenseController');
const { authenticate } = require('../middleware/auth');

router.use(authenticate);
router.get('/categories', ctrl.listCategories);
router.get('/',           ctrl.list);
router.get('/summary',    ctrl.summary);
router.post('/',          ctrl.create);
router.put('/:id',        ctrl.update);
router.delete('/:id',     ctrl.remove);
router.post('/labour/generate', ctrl.generateLabourEntries);

module.exports = router;
