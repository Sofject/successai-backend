import mongoose from "mongoose";

const KanbanColumnSchema = new mongoose.Schema(
    {
        title: {
            type: String,
            required: true,
        },
        user: {
            type: String
        },
        totalDeals: {
            type: Number,
            default: 0
        },
        isDefault: {
            type: Boolean,
            default: false
        },
        totalAmount: {
            type: Number,
            default: 0
        },
        isDeleted: {
            type: Boolean,
            default: false,
        },
        position: {
            type: Number,
            default: 1,
        },
        visible: {
            type: Boolean,
            default: true,
        },
    },
    { timestamps: true }
);

const KanbanColumn = mongoose.model('kanbanColumnBoard', KanbanColumnSchema);
export default KanbanColumn;