const router = require('express').Router();
const ctrl   = require('../controllers/salesController');
const { authenticate } = require('../middleware/auth');

router.use(authenticate);
router.get('/',     ctrl.list);
router.get('/:id',  ctrl.get);
router.post('/',    ctrl.create);
router.delete('/:id', ctrl.remove);

module.exports = router;
