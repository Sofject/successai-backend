import KanbanColumn from './models/KanbanColumn.js';
import KanBanTicket from './models/KanbanTicket.js';
import Campaign from '../campaigns/models/campaign.model.js';
import CampaignEmailLabel from '../campaigns/models/campaign-email-label.model.js';

export const createColumn = async (req, res) => {
    const { title, email } = req.body;
    try {
        if (!title) {
            return res.status(400).json({ message: 'Column title is required', status: false });
        }
        const isExist = await KanbanColumn.findOne({
            title,
            user: email,
            isDeleted: false
        });
        if (isExist) {
            return res.status(400).json({ message: 'Column already exists' });
        }
        const nextPosition = await KanbanColumn.find({ user: email }).sort({ position: -1 }).limit(1);
        const column = new KanbanColumn({
            title,
            user: email,
            position: nextPosition.length > 0 ? nextPosition[0].position + 1 : 1,
        });
        await column.save();
        return res.status(201).json({ message: "Column created successfully", status: true });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
}

export const getColumns = async (req, res) => {
    try {
        const { user_id,workspaceId } = req.params;
        const columns = await KanbanColumn.find({ user: user_id, isDeleted: false }).sort({ position: 1 });
        if (columns.length === 0) {

            // const defaultLabels = await CampaignEmailLabel.find({ createdBy: user_id,workspaceId: workspaceId }).select('name').lean(); 
            const defaultLabels = await CampaignEmailLabel.find({}).select('name').lean(); 
            const defaultColumns = defaultLabels.map(label => label.name);


            const isDefaultColumnsDeleted = await KanbanColumn.findOne({ user: user_id, $or: [...defaultColumns.map((column) => ({ title: column, isDeleted: true }))] });
            if (isDefaultColumnsDeleted) {
                return res.status(200).json({ data: columns, status: true });
            } else {
                const columns = await KanbanColumn.insertMany(defaultColumns.map((title) => ({ title, user: user_id, isDefault: true })));
                return res.status(200).json({ data: columns, status: true });
            }
        }
        return res.status(200).json({ data: columns, status: true });
    } catch (error) {
        return res.status(500).send(error.message);
    }
}

export const deleteColumn = async (req, res) => {
    try {
        const { columnId } = req.params;
        const ticketAssigned = await KanBanTicket.find({ columnId, isDeleted: false });
        // const leadResponse  = await leadResponsesModel.find({ "dealConfig.columnId":columnId, isDeleted: false });
        if (ticketAssigned.length > 0 || leadResponse.length > 0) {
            return res.status(400).json({ message: 'Column is not empty or Tickets available in this column' });
        }
        const result = await KanbanColumn.findByIdAndUpdate({ _id: columnId }, { isDeleted: true });
        if (result) {
            return res.status(200).send({ message: 'Column deleted successfully', status: true });
        }
        throw new Error('Column not found');
    } catch (error) {
        return res.status(500).send(error.message);
    }
}

export const updateColumn = async (req, res) => {
    try {
        const { columnId } = req.params;
        const { title, email } = req.body;

        const campaigns = await Campaign.find({ clientEmail: email }).select('_id').lean();
        const campaignIds = campaigns.map(campaign => campaign._id);

        if (!title) {
            return res.status(400).json({ message: 'Column title is required', status: false });
        }
        if (!columnId) {
            return res.status(400).json({ message: 'Column ID is required', status: false });
        }
        const isExist = await KanbanColumn.findOne({
            title,
            user: email,
            _id: { $ne: columnId },
        });
        if (isExist) {
            return res.status(400).json({ message: 'Column already exists', status: false });
        }
        const result = await KanbanColumn
            .findByIdAndUpdate({
                _id: columnId
            }, { title });
        // const leadResponse = await leadResponsesModel.updateMany(
        //     { campaignId: { $in: campaignIds }, status: result.title },
        //     { $set: { "status": title } }
        // );
        if (result) {
            return res.status(200).json({ message: 'Column updated successfully', status: true });
        }
        throw new Error('Column not found');
    }
    catch (error) {
        return res
            .status(500)
            .send(error.message);
    }
}

export const moveColumn = async (req, res) => {
    try {

        const { positions } = req.body;
        await Promise.all(positions.map(async (position, index) => {
            await KanbanColumn.findByIdAndUpdate({ _id: position.columnId }, { position: position.position });
        }));

        return res.status(200).json({ message: 'Column Re-arranged successfully', status: true });

    } catch (error) {
        console.log(error);
        return res.status(500).send(error.message);
    }
}

export const columnVisiblility = async (req, res) => {
    try {
        const { columnId } = req.params;
        const { visible } = req.body;
        const result = await KanbanColumn
            .findByIdAndUpdate({
                _id: columnId
            }, { visible });
        if (result) {
            return res.status(200).json({ message: 'Column visibility updated successfully', status: true });
        }
        throw new Error('Column not found');
    }
    catch (error) {
        return res
            .status(500)
            .send(error.message);
    }
}