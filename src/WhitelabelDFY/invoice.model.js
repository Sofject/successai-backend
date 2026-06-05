import mongoose from 'mongoose';

const PartnerInvoiceSchema = new mongoose.Schema(
  {
    partnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    partnerName: String,
    partnerEmail: String,

    totalOrders: {
      type: Number,
      required: true
    },
    totalDomains: {
      type: Number,
      required: true
    },
    totalMailboxCount: {
      type: Number,
      default: 0
    },
    subTotalAmount: {
      type: Number,
      required: true
    },
    currency: {
      type: String,
      default: 'USD',
      uppercase: true
    },
    taxPercentage: {
      type: Number,
      default: 0
    },
    taxAmount: {
      type: Number,
      default: 0
    },
    totalAmount: {
      type: Number,
      required: true
    },

    orders: [
      {
        orderId: mongoose.Schema.Types.ObjectId,
        userEmail: String,
        domainsCount: Number,
        mailboxCount: { type: Number, default: 0 },
        amount: Number,
        createdAt: Date
      }
    ]
  },
  { _id: false }
);

const DFYInvoiceSchema = new mongoose.Schema(
  {
    invoiceNumber: {
      type: String,
      required: true,
      unique: true
    },
    month: {
      type: Number,
      required: true
    },
    year: {
      type: Number,
      required: true
    },
    currency: {
      type: String,
      default: 'USD',
      uppercase: true
    },
    partners: {
      type: [PartnerInvoiceSchema],
      required: true
    },
    grandTotalAmount: {
      type: Number,
      required: true
    },
    generatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    }
  },
  { timestamps: true }
);

DFYInvoiceSchema.pre('validate', function (next) {
  if (!this.invoiceNumber) {
    const m = String(this.month).padStart(2, '0');
    this.invoiceNumber = `INV-${this.year}${m}-${Date.now()}`;
  }
  next();
});

const DFYInvoice = mongoose.model("DFYInvoice", DFYInvoiceSchema, 'dfy_invoice');

export default DFYInvoice;
