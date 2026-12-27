import { Router } from 'express';
import mongoose from 'mongoose';
import { authenticate, AuthenticatedRequest } from '../../common/middleware/auth';
import { asyncHandler, NotFoundError, ValidationError } from '../../common/filters/error-filter';
import { SavedQuestion } from './saved-question.model';
import { sanitizeAnswer } from './sanitize';

const router = Router();

const MAX_QUESTION = 5000;

function serializeSaved(item: any) {
  return {
    id: String(item._id),
    questionKey: item.questionKey,
    question: item.question,
    topic: item.topic,
    subtopic: item.subtopic,
    difficulty: item.difficulty,
    questionType: item.questionType,
    isCoding: !!item.isCoding,
    isSystemDesign: !!item.isSystemDesign,
    isProjectInterview: !!item.isProjectInterview,
    questionId: item.questionId,
    source: item.source?.kind ? item.source : undefined,
    answer: item.answer ?? undefined,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

/** Normalized text used to detect the same question saved twice. */
export function normalizeQuestionKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').replace(/[?.!]+$/, '').toLowerCase();
}

function requireUserId(req: AuthenticatedRequest): string {
  if (!req.user?.id) throw new ValidationError('Authentication required');
  return req.user.id;
}

function requireObjectId(value: string): string {
  if (!mongoose.isValidObjectId(value)) throw new NotFoundError('Saved question not found');
  return value;
}

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function cleanId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return /^[a-fA-F0-9]{24}$/.test(value) ? value : undefined;
}

function cleanSource(value: unknown): { kind: 'session' | 'question'; sessionId?: string; questionId?: string } | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const kind = raw.kind === 'session' || raw.kind === 'question' ? raw.kind : undefined;
  if (!kind) return undefined;
  const questionId = cleanId(raw.questionId);
  if (kind === 'session') {
    const sessionId = cleanId(raw.sessionId);
    if (!sessionId || !questionId) return undefined;
    return { kind, sessionId, questionId };
  }
  if (!questionId) return undefined;
  return { kind, questionId };
}

function cleanQuestion(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new ValidationError('Question is required');
  const question = value.trim();
  if (question.length > MAX_QUESTION) throw new ValidationError('Question is too long');
  return question;
}

// GET /api/saved-questions — only the signed-in user's items.
router.get(
  '/',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = requireUserId(req);
    const items = await SavedQuestion.find({ userId }).sort({ createdAt: -1 }).limit(500).lean();
    res.json({ success: true, data: items.map(serializeSaved) });
  })
);

// POST /api/saved-questions — save a question. Saving the same question twice
// for the same user returns the existing item instead of creating a duplicate.
router.post(
  '/',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = requireUserId(req);
    const question = cleanQuestion(req.body?.question);
    const questionKey = normalizeQuestionKey(question);
    const answer = sanitizeAnswer(req.body?.answer);
    const fields = {
      question,
      topic: cleanText(req.body?.topic, 200),
      subtopic: cleanText(req.body?.subtopic, 200),
      difficulty: cleanText(req.body?.difficulty, 40),
      questionType: cleanText(req.body?.questionType, 80),
      isCoding: req.body?.isCoding === true,
      isSystemDesign: req.body?.isSystemDesign === true,
      isProjectInterview: req.body?.isProjectInterview === true,
      questionId: cleanId(req.body?.questionId),
      source: cleanSource(req.body?.source),
    };

    const existing = await SavedQuestion.findOne({ userId, questionKey });
    if (existing) {
      if (answer && !existing.answer) {
        existing.answer = answer;
        await existing.save();
      }
      return res.json({ success: true, data: serializeSaved(existing), message: 'Question already saved' });
    }

    try {
      const created = await SavedQuestion.create({ userId, questionKey, ...fields, answer });
      return res.status(201).json({ success: true, data: serializeSaved(created) });
    } catch (error: any) {
      if (error?.code === 11000) {
        const raced = await SavedQuestion.findOne({ userId, questionKey });
        if (raced) return res.json({ success: true, data: serializeSaved(raced) });
      }
      throw error;
    }
  })
);

// PATCH /api/saved-questions/:id — store the answer generated later.
router.patch(
  '/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = requireUserId(req);
    const id = requireObjectId(req.params.id);
    const item = await SavedQuestion.findOne({ _id: id, userId });
    if (!item) throw new NotFoundError('Saved question not found');
    const answer = sanitizeAnswer(req.body?.answer);
    if (!answer) throw new ValidationError('A valid answer is required');
    item.answer = answer;
    await item.save();
    res.json({ success: true, data: serializeSaved(item) });
  })
);

// DELETE /api/saved-questions/:id
router.delete(
  '/:id',
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = requireUserId(req);
    const id = requireObjectId(req.params.id);
    const item = await SavedQuestion.findOneAndDelete({ _id: id, userId });
    if (!item) throw new NotFoundError('Saved question not found');
    res.json({ success: true, data: { id: String(item._id) } });
  })
);

export default router;
