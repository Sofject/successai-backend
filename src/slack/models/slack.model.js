import { Schema, model } from 'mongoose';
import { Channel, Status, Subject } from '../slack.constant.js';

const slack = new Schema({
  subject: {
    type: String,
    enum: Object.values(Subject),
    required: true,
  },
  channel: {
    type: String,
    enum: Object.values(Channel),
    required: true,
  },
  status: {
    type: String,
    enum: Object.values(Status),
    required: true,
  },
  payload: {
    type: Object,
    required: true,
  },
}, { timestamps:true });

slack.index({ createdAt: 1 },{ expires: '45d' });

const Slack = model('Slack', slack);

export default Slack;
