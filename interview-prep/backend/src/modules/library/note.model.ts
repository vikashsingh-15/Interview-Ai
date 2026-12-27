import mongoose, { Schema, Document, Model } from 'mongoose';

export interface INote extends Document {
  userId: mongoose.Types.ObjectId;
  question: string;
  answerHtml: string;
  answerText: string;
  createdAt: Date;
  updatedAt: Date;
}

const noteSchema = new Schema<INote>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    question: { type: String, required: true, trim: true, maxlength: 5000 },
    answerHtml: { type: String, default: '', maxlength: 500000 },
    answerText: { type: String, default: '', maxlength: 500000 },
  },
  { timestamps: true }
);

noteSchema.index({ userId: 1, updatedAt: -1 });

const Note: Model<INote> =
  (mongoose.models.Note as Model<INote>) || mongoose.model<INote>('Note', noteSchema);

export { Note };
export default Note;
