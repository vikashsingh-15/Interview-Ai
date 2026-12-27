import { Router } from 'express';
import mongoose from 'mongoose';
import { authenticate, AuthenticatedRequest } from '../../common/middleware/auth';
import { asyncHandler, NotFoundError, ValidationError } from '../../common/filters/error-filter';
import { Note } from './note.model';
import { sanitizeRichHtml, htmlToText } from './sanitize';

const router = Router();

const MAX_QUESTION = 5000;
const MAX_ANSWER = 400000;

function serializeNote(note: any) {
  return {
    id: String(note._id),
    question: note.question,
    answerHtml: note.answerHtml || '',
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  };
}

function cleanQuestion(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new ValidationError('Question is required');
  const question = value.trim();
  if (question.length > MAX_QUESTION) throw new ValidationError('Question is too long');
  return question;
}

function cleanAnswer(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ValidationError('Answer must be text');
  if (value.length > MAX_ANSWER) throw new ValidationError('Answer is too long');
  return sanitizeRichHtml(value);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function requireUserId(req: AuthenticatedRequest): string {
  if (!req.user?.id) throw new ValidationError('Authentication required');
  return req.user.id;
}

function requireObjectId(value: string): string {
  if (!mongoose.isValidObjectId(value)) throw new NotFoundError('Note not found');
  return value;
}

// GET /api/notes?q=
router.get(
  '/',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = requireUserId(req);
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    const filter: Record<string, unknown> = { userId: new mongoose.Types.ObjectId(userId) };
    if (query) {
      const pattern = new RegExp(escapeRegex(query), 'i');
      filter.$or = [{ question: pattern }, { answerText: pattern }];
    }
    const notes = await Note.find(filter).sort({ updatedAt: -1 }).limit(200).lean();
    res.json({ success: true, data: notes.map(serializeNote) });
  })
);

// GET /api/notes/:id
router.get(
  '/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = requireUserId(req);
    const id = requireObjectId(req.params.id);
    const note = await Note.findOne({ _id: id, userId }).lean();
    if (!note) throw new NotFoundError('Note not found');
    res.json({ success: true, data: serializeNote(note) });
  })
);

// POST /api/notes
router.post(
  '/',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = requireUserId(req);
    const question = cleanQuestion(req.body?.question);
    const answerHtml = cleanAnswer(req.body?.answerHtml);
    const note = await Note.create({
      userId,
      question,
      answerHtml,
      answerText: htmlToText(answerHtml),
    });
    res.status(201).json({ success: true, data: serializeNote(note) });
  })
);

// PATCH /api/notes/:id
router.patch(
  '/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = requireUserId(req);
    const id = requireObjectId(req.params.id);
    const note = await Note.findOne({ _id: id, userId });
    if (!note) throw new NotFoundError('Note not found');

    if (req.body?.question !== undefined) note.question = cleanQuestion(req.body.question);
    if (req.body?.answerHtml !== undefined) {
      note.answerHtml = cleanAnswer(req.body.answerHtml);
      note.answerText = htmlToText(note.answerHtml);
    }
    await note.save();
    res.json({ success: true, data: serializeNote(note) });
  })
);

// DELETE /api/notes/:id
router.delete(
  '/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = requireUserId(req);
    const id = requireObjectId(req.params.id);
    const note = await Note.findOneAndDelete({ _id: id, userId });
    if (!note) throw new NotFoundError('Note not found');
    res.json({ success: true, data: { id: String(note._id) } });
  })
);

export default router;
