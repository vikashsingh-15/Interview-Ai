import mongoose, { Schema, Document, Model } from 'mongoose';

export interface ISavedQuestionSource {
  kind: 'session' | 'question';
  sessionId?: string;
  questionId?: string;
}

export interface ISavedQuestion extends Document {
  userId: mongoose.Types.ObjectId;
  questionKey: string;
  question: string;
  topic?: string;
  subtopic?: string;
  difficulty?: string;
  questionType?: string;
  isCoding?: boolean;
  isSystemDesign?: boolean;
  isProjectInterview?: boolean;
  questionId?: string;
  source?: ISavedQuestionSource;
  answer?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const savedQuestionSchema = new Schema<ISavedQuestion>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    questionKey: { type: String, required: true, maxlength: 6000 },
    question: { type: String, required: true, trim: true, maxlength: 5000 },
    topic: { type: String, maxlength: 200 },
    subtopic: { type: String, maxlength: 200 },
    difficulty: { type: String, maxlength: 40 },
    questionType: { type: String, maxlength: 80 },
    isCoding: { type: Boolean, default: false },
    isSystemDesign: { type: Boolean, default: false },
    isProjectInterview: { type: Boolean, default: false },
    questionId: { type: String, maxlength: 64 },
    source: {
      kind: { type: String, enum: ['session', 'question'] },
      sessionId: { type: String, maxlength: 64 },
      questionId: { type: String, maxlength: 64 },
    },
    answer: { type: Schema.Types.Mixed },
  },
  { timestamps: true, minimize: false }
);

// One saved row per user and normalized question text. The unique index makes
// a double click or two tabs unable to save the same question twice.
savedQuestionSchema.index({ userId: 1, questionKey: 1 }, { unique: true });
savedQuestionSchema.index({ userId: 1, createdAt: -1 });

const SavedQuestion: Model<ISavedQuestion> =
  (mongoose.models.SavedQuestion as Model<ISavedQuestion>) ||
  mongoose.model<ISavedQuestion>('SavedQuestion', savedQuestionSchema);

export { SavedQuestion };
export default SavedQuestion;
