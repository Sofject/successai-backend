import express from 'express';
import * as column from './column.controller.js'
import * as ticket from './ticket.controller.js'

const router = express.Router();

router.post('/column/create', column.createColumn);
router.get('/column/get/:user_id/:workspaceId', column.getColumns);
router.delete('/column/delete/:columnId', column.deleteColumn);
router.put('/column/update/:columnId', column.updateColumn);
router.put('/column/move', column.moveColumn);
router.put('/column/visible/:columnId', column.columnVisiblility);


router.get('/ticket/get/:email', ticket.getTickets);
router.post('/ticket/create', ticket.createTicket);
router.put('/ticket/update/:ticketId', ticket.editTicket);
router.delete('/ticket/delete/:ticketId', ticket.deleteTicket);
router.put('/ticket/move/:ticketId', ticket.moveTicket);
router.put('/updatelabel/:campaignId/:labelId', ticket.updateLabel);

export default router;
