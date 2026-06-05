import mongoose from "mongoose";

const CRMDashboardTicketSchema = new mongoose.Schema(
    {
        columnId: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
        },
        email: {
            type: String,
            required: true,
            toLowerCase: true,
        },
        secondaryEmail: {
            type: String,
            required: false,
            toLowerCase: true,
        },
        total: {
            type: Number,
            required: false,
        },
        notes: {
            type: String,
            required: false,
        },
        date: {
            type: Date,
            required: false,
        },
        isDeleted: {
            type: Boolean,
            default: false,
        }
    },
    { timestamps: true }
);

const KanBanTicket = mongoose.model('kanbanBoardTicket', CRMDashboardTicketSchema);
export default KanBanTicket;