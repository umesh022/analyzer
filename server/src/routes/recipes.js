const router = require('express').Router();
const ctrl   = require('../controllers/recipeController');
const { authenticate, requireOwner } = require('../middleware/auth');

router.use(authenticate);
router.get('/product/:productId', ctrl.getByProduct);
router.post('/',                  requireOwner, ctrl.upsert);
router.delete('/:id',             requireOwner, ctrl.remove);

module.exports = router;
