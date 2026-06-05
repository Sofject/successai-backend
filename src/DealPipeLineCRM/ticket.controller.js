import KanbanColumn from './models/KanbanColumn.js';
import KanBanTicket from './models/KanbanTicket.js';
import CampaignEmailLabel from '../campaigns/models/campaign-email-label.model.js'
import * as campaignsService from "../campaigns/campaign.service.js";

export const createTicket = async (req, res) => {
    const { columnId, email, secondaryEmail, totalAmount, date, notes
    } = req.body;
    try {
        const ticket = new KanBanTicket({
            columnId,
            email,
            secondaryEmail,
            total: totalAmount,
            date: new Date(date),
            notes
        });
        await KanbanColumn.findByIdAndUpdate({ _id: columnId }, { $inc: { totalDeals: 1, totalAmount: totalAmount } });
        await ticket.save();
        return res.status(201).json({ message: "Ticket created successfully", status: true });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
}

export const editTicket = async (req, res) => {
    try {
        const { ticketId } = req.params;
        const { columnId, email, secondaryEmail, totalAmount, date, notes
        } = req.body;
        if (!ticketId) {
            throw new Error('Ticket ID is required');
        }
        const isManuallyAdded = await KanBanTicket.findById(ticketId);
        if (isManuallyAdded) {
            const result = await KanBanTicket.findByIdAndUpdate({ _id: ticketId }, {
                columnId,
                email,
                secondaryEmail,
                total: totalAmount,
                date,
                notes
            }, { new: true });
            if (result.total !== totalAmount) {
                const amountChange = totalAmount - result.total;
                await KanbanColumn.findByIdAndUpdate({ _id: columnId }, { $inc: { totalAmount: amountChange } });
            }
            if (result) {
                return res.status(200).json({ message: 'Ticket updated successfully', status: true });
            }
        } else {
            // const leadResponse = await leadResponsesModel.findOne({ _id: ticketId });
            // if (leadResponse) {

            //     await leadResponsesModel.updateOne({ _id: ticketId }, { $set: { "dealConfig.notes": notes } });

            //     return res.status(200).json({ message: 'Ticket updated successfully', status: true });
            // }
        }

    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
}

export const getTickets = async (req, res) => {
    try {
        const { email } = req.params;
        const tickets = await KanBanTicket.find({ email, isDeleted: false }).lean();
        return res.status(200).json({ data: tickets, status: true });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
}

export const deleteTicket = async (req, res) => {
    try {
        const { ticketId } = req.params;
        const result = await KanBanTicket.findByIdAndUpdate({ _id: ticketId }, { isDeleted: true });
        if (!result) {

            // const leadResponse = await leadResponsesModel.findOne({ _id: ticketId });
            // if (leadResponse) {
            //     await leadResponsesModel.updateOne({ _id: ticketId }, { $set: { "dealConfig.isDeleted": true } });
            // }
            return res.status(200).json({ message: 'Ticket deleted successfully', status: true });

        } else {

            await KanbanColumn.findByIdAndUpdate({ _id: result?.columnId }, { $inc: { totalDeals: -1, totalAmount: - (result.total > 0 ? result.total : 0) } });
            return res.status(200).json({ message: 'Ticket deleted successfully', status: true });
        }

    }
    catch (error) {
        return res.status(500).json({ error: error.message });
    }
}

export const moveTicket = async (req, res) => {
    try {
        const { ticketId } = req.params;
        const { sourceId, destinationId } = req.body;
        const isTicketExists = await KanBanTicket.findOne({
            _id
                : ticketId, columnId: sourceId
        });
        if (isTicketExists) {
            await KanBanTicket.findByIdAndUpdate
                ({ _id: ticketId, columnId: sourceId }, { columnId: destinationId });
        } else {
            // const leadResponse = await leadResponsesModel.findOne({ _id: ticketId });
            // if (leadResponse) {
            //     const column = await KanbanColumn.findOne({ _id: destinationId, isDeleted: false });
            //     if (column) {
            //         leadResponse.previousStatus = leadResponse.status;
            //         if (column.title == "Replied") {
            //             leadResponse.replied = true;
            //             leadResponse.status = column.title;
            //             leadResponse.previousStatus = leadResponse.status;
            //             await leadResponse.save()
            //         } else {
            //             leadResponse.replied = false;
            //             leadResponse.status = column.title == "Unenrolled" ? "Unsubscribed" : column.title == "Interested Replies" ? "Interested" : column.title;
            //             await leadResponse.save()
            //         }

            //     }
            // }
        }


        return res.status(200).json({ message: 'Ticket moved successfully', status: true });
    }
    catch (error) {
        return res.status(500).json({ error: error.message });
    }
}

export const updateLabel = async (req, res) => {
    try {
        const { campaignId,labelId } = req.params;
        const labelName = await KanbanColumn.findOne({ _id: labelId, isDeleted: false },{title:1,_id:0});
        const campaignEmailLabelId = await CampaignEmailLabel.findOne({ name: { $regex: `.*${labelName.title}.*`, $options: 'i' } },{_id:1});

        if(campaignEmailLabelId){
            const updatelabel = await campaignsService.updateCampaignEmail(
                campaignId,
                campaignEmailLabelId
            );
            
            if(updatelabel){
                return res.status(200).json({ message: 'Ticket moved successfully', status: true });
            } else {
                return res.status(200).json({ message: 'something went wroung while updating...', status: true });    
            }
        } else {
            return res.status(200).json({ message: 'Label Not Found', status: true });
        }
    }
    catch (error) {
        return res.status(500).json({ error: error.message });
    }
}