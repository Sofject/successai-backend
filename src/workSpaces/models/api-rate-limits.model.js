import mongoose from 'mongoose';

const rateLimitsSchema = new mongoose.Schema(
    {
        priceId: {
            type: String,
            required: true,
            unique: true,
        },
        planName: {
            type: String,
        },
        perMin: {
            type: Number,
            required: true,
            default: 0,
        },
        perHour: {
            type: Number,
            required: true,
            default: 0,
        },
        perDay: {
            type: Number,
            required: true,
            default: 0,
        },
    },
    {
        timestamps: true,
    }
);

const RateLimits = mongoose.model('ApiRateLimits', rateLimitsSchema);

export default RateLimits;
