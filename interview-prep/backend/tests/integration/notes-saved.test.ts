import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import config from '../../src/config';
import { app } from '../../src/index';
import { createSession } from '../../src/common/middleware/auth';
import User from '../../src/modules/auth/user.model';
import { Note } from '../../src/modules/library/note.model';
import { SavedQuestion } from '../../src/modules/library/saved-question.model';
import { Question } from '../../src/modules/questions/question.model';

jest.setTimeout(120000);

let database: MongoMemoryServer;
let ownerAgent: ReturnType<typeof request.agent>;
let otherAgent: ReturnType<typeof request.agent>;
let ownerId: string;
let otherId: string;

beforeAll(async () => {
  database = await MongoMemoryServer.create();
  await mongoose.connect(database.getUri());
  const [owner, other] = await User.create([
    { email: 'notes-owner@example.test', name: 'Notes Owner', googleId: 'notes-owner', isEmailVerified: true },
    { email: 'notes-other@example.test', name: 'Notes Other', googleId: 'notes-other', isEmailVerified: true },
  ]);
  ownerId = String(owner._id);
  otherId = String(other._id);
  ownerAgent = request.agent(app);
  otherAgent = request.agent(app);
  ownerAgent.set('Cookie', `${config.auth.cookieName}=${await createSession(ownerId)}`);
  otherAgent.set('Cookie', `${config.auth.cookieName}=${await createSession(otherId)}`);
});

afterAll(async () => {
  await mongoose.disconnect();
  await database.stop();
});

test('notes sanitize pasted HTML and allow only the owner to read, edit and delete', async () => {
  const riskyHtml = [
    '<h2>Heading</h2>',
    '<p onclick="alert(1)">Intro <strong>bold</strong> with TTL cache ',
    '<a href="javascript:alert(2)">bad link</a> ',
    '<a href="https://example.com/docs">good link</a></p>',
    '<script>alert("xss")</script>',
    '<iframe src="https://evil.test"></iframe>',
    '<style>body{display:none}</style>',
    '<!-- hidden comment -->',
    '<img src="x" onerror="alert(3)">',
    '<ul><li>First point</li></ul>',
    '<table><thead><tr><th>Column</th></tr></thead><tbody><tr><td>Value</td></tr></tbody></table>',
    '<pre><code class="language-js">const x = 1 &lt; 2;</code></pre>',
  ].join('');

  expect((await request(app).get('/api/notes')).status).toBe(401);

  const created = await ownerAgent.post('/api/notes').send({
    question: 'Explain HTTP caching',
    answerHtml: riskyHtml,
  });
  expect(created.status).toBe(201);
  const note = created.body.data;
  expect(note.question).toBe('Explain HTTP caching');

  // Safe formatting is kept.
  expect(note.answerHtml).toContain('<h2>Heading</h2>');
  expect(note.answerHtml).toContain('<strong>bold</strong>');
  expect(note.answerHtml).toContain('<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">good link</a>');
  expect(note.answerHtml).toContain('<ul><li>First point</li></ul>');
  expect(note.answerHtml).toContain('<table>');
  expect(note.answerHtml).toContain('<th>Column</th>');
  expect(note.answerHtml).toContain('<pre><code class="language-js">');
  // Unsafe content is removed.
  expect(note.answerHtml).not.toMatch(/<script|<iframe|<style|<img|onclick|onerror|javascript:|hidden comment/i);

  // Owner reads the note by id, list and search (question and answer text).
  expect((await ownerAgent.get(`/api/notes/${note.id}`)).status).toBe(200);
  expect((await ownerAgent.get('/api/notes')).body.data.map((item: any) => item.id)).toContain(note.id);
  expect((await ownerAgent.get('/api/notes').query({ q: 'HTTP caching' })).body.data.map((item: any) => item.id)).toContain(note.id);
  expect((await ownerAgent.get('/api/notes').query({ q: 'TTL' })).body.data.map((item: any) => item.id)).toContain(note.id);
  expect((await ownerAgent.get('/api/notes').query({ q: 'no-such-note-text' })).body.data).toEqual([]);

  // Another user cannot read, search, edit or delete it.
  const otherList = await otherAgent.get('/api/notes');
  expect(otherList.status).toBe(200);
  expect(otherList.body.data.map((item: any) => item.id)).not.toContain(note.id);
  expect((await otherAgent.get('/api/notes').query({ q: 'HTTP caching' })).body.data).toEqual([]);
  expect((await otherAgent.get(`/api/notes/${note.id}`)).status).toBe(404);
  expect((await otherAgent.patch(`/api/notes/${note.id}`).send({
    question: 'Stolen note',
    answerHtml: '<p>Changed by another user</p>',
  })).status).toBe(404);
  expect((await otherAgent.delete(`/api/notes/${note.id}`)).status).toBe(404);
  const untouched = await ownerAgent.get(`/api/notes/${note.id}`);
  expect(untouched.status).toBe(200);
  expect(untouched.body.data.question).toBe('Explain HTTP caching');

  // The owner can edit, and the edit is sanitized again.
  const patched = await ownerAgent.patch(`/api/notes/${note.id}`).send({
    question: 'Explain HTTP caching (edited)',
    answerHtml: '<p>Updated <b>bold</b><script>bad()</script><a href="javascript:bad()">link</a></p>',
  });
  expect(patched.status).toBe(200);
  expect(patched.body.data.question).toBe('Explain HTTP caching (edited)');
  expect(patched.body.data.answerHtml).toContain('<b>bold</b>');
  expect(patched.body.data.answerHtml).not.toMatch(/<script|javascript:/i);
  expect((await ownerAgent.get('/api/notes').query({ q: 'Updated' })).body.data.map((item: any) => item.id)).toContain(note.id);

  // The owner deletes it; the note is gone for everyone.
  expect((await ownerAgent.delete(`/api/notes/${note.id}`)).status).toBe(200);
  expect((await ownerAgent.get(`/api/notes/${note.id}`)).status).toBe(404);
  expect((await otherAgent.delete(`/api/notes/${note.id}`)).status).toBe(404);
});

test('saved questions sanitize answers, never duplicate the same question and stay owner-only', async () => {
  const question = 'How does a write-ahead log work?';
  const questionId = '507f1f77bcf86cd799439011';

  expect((await request(app).get('/api/saved-questions')).status).toBe(401);

  const first = await ownerAgent.post('/api/saved-questions').send({
    question: `  ${question}  `,
    topic: 'Databases',
    subtopic: 'WAL',
    difficulty: 'HARD',
    questionType: 'CONCEPTUAL',
    questionId,
    source: { kind: 'question', questionId },
    answer: {
      sections: {
        direct: 'WAL appends changes before applying them.',
        why: 'Durability',
        summary: 'Atomic and durable',
        hidden: 'must be dropped',
      },
      detailed: { keyPoints: ['Append first', 'Flush before commit'], unknown: 'must be dropped' },
      unknownTopLevel: 'must be dropped',
      legacyAnswer: 'plain answer',
    },
  });
  expect(first.status).toBe(201);
  const saved = first.body.data;
  expect(saved.question).toBe(question);
  expect(saved.topic).toBe('Databases');
  expect(saved.questionId).toBe(questionId);
  expect(saved.answer.sections.direct).toBe('WAL appends changes before applying them.');
  expect(saved.answer.sections.hidden).toBeUndefined();
  expect(saved.answer.detailed.keyPoints).toEqual(['Append first', 'Flush before commit']);
  expect(saved.answer.detailed.unknown).toBeUndefined();
  expect(saved.answer.unknownTopLevel).toBeUndefined();
  expect(saved.answer.legacyAnswer).toBe('plain answer');

  // Saving the same question again with different case, spacing and trailing
  // punctuation returns the same saved row instead of a duplicate.
  const duplicate = await ownerAgent.post('/api/saved-questions').send({
    question: 'how does a write-ahead log work',
  });
  expect(duplicate.status).toBe(200);
  expect(duplicate.body.data.id).toBe(saved.id);
  expect(await SavedQuestion.countDocuments({ userId: new mongoose.Types.ObjectId(ownerId) })).toBe(1);
  expect(await SavedQuestion.countDocuments({ userId: new mongoose.Types.ObjectId(otherId) })).toBe(0);

  // Owner list contains it; the other user's list does not.
  expect((await ownerAgent.get('/api/saved-questions')).body.data.map((item: any) => item.id)).toContain(saved.id);
  const otherList = await otherAgent.get('/api/saved-questions');
  expect(otherList.status).toBe(200);
  expect(otherList.body.data.map((item: any) => item.id)).not.toContain(saved.id);

  // The other user may save their own copy; each user has a separate row.
  const otherCopy = await otherAgent.post('/api/saved-questions').send({ question });
  expect(otherCopy.status).toBe(201);
  expect(otherCopy.body.data.id).not.toBe(saved.id);

  // Another user cannot update the answer or delete the owner's saved question.
  expect((await otherAgent.patch(`/api/saved-questions/${saved.id}`).send({
    answer: { sections: { direct: 'Stolen answer' } },
  })).status).toBe(404);
  expect((await otherAgent.delete(`/api/saved-questions/${saved.id}`)).status).toBe(404);
  const afterAttack = (await ownerAgent.get('/api/saved-questions')).body.data.find((item: any) => item.id === saved.id);
  expect(afterAttack.answer.sections.direct).toBe('WAL appends changes before applying them.');
  expect((await otherAgent.delete('/api/saved-questions/not-a-valid-id')).status).toBe(404);

  // The owner can store a later-generated answer; unknown keys are dropped.
  const updated = await ownerAgent.patch(`/api/saved-questions/${saved.id}`).send({
    answer: { sections: { direct: 'Updated answer', summary: 'Done' }, bogus: 'drop me' },
  });
  expect(updated.status).toBe(200);
  expect(updated.body.data.answer.sections.direct).toBe('Updated answer');
  expect(updated.body.data.answer.bogus).toBeUndefined();
  expect((await ownerAgent.patch(`/api/saved-questions/${saved.id}`).send({ answer: 'not-an-object' })).status).toBe(400);

  // The owner can delete it; the other user's copy is unaffected.
  expect((await ownerAgent.delete(`/api/saved-questions/${saved.id}`)).status).toBe(200);
  expect((await ownerAgent.get('/api/saved-questions')).body.data.map((item: any) => item.id)).not.toContain(saved.id);
  expect((await otherAgent.get('/api/saved-questions')).body.data.map((item: any) => item.id)).toContain(otherCopy.body.data.id);
});

test('clearing practice data keeps notes and saved questions intact', async () => {
  const email = 'notes-reset@example.test';
  const user = await User.create({
    email, name: 'Reset Notes User', googleId: 'notes-reset-user', isEmailVerified: true,
  });
  const userId = String(user._id);
  const agent = request.agent(app);
  agent.set('Cookie', `${config.auth.cookieName}=${await createSession(userId)}`);

  const noteRes = await agent.post('/api/notes').send({
    question: 'Keep this note after reset',
    answerHtml: '<h3>Keep</h3><p>Formatting stays.</p>',
  });
  expect(noteRes.status).toBe(201);
  const savedRes = await agent.post('/api/saved-questions').send({
    question: 'Keep this saved question after reset',
    topic: 'Operating systems',
    answer: { sections: { direct: 'Stored answer survives reset', summary: 'Done' } },
  });
  expect(savedRes.status).toBe(201);

  // Practice data that the reset must remove.
  await Question.create({
    ownerUserId: userId,
    question: 'Practice question that reset removes',
    topic: 'Operating systems',
    subtopic: 'Threads',
    concepts: ['threads'],
    difficulty: 'MEDIUM',
    questionType: 'CONCEPTUAL',
    archetype: 'CONCEPTUAL',
    provenance: 'USER_CREATED',
    qualityStatus: 'approved',
  });
  await mongoose.model('DailySession').create({
    userId,
    sessionDate: new Date(),
    userDayNumber: 1,
  });

  const reset = await agent.post('/api/auth/me/reset').send({ confirmation: 'RESET' });
  expect(reset.status).toBe(200);

  // Practice data is gone.
  expect(await Question.countDocuments({ ownerUserId: userId })).toBe(0);
  expect(await mongoose.model('DailySession').countDocuments({ userId })).toBe(0);

  // Notes and saved questions remain readable with the same content.
  const notes = await agent.get('/api/notes');
  expect(notes.status).toBe(200);
  expect(notes.body.data).toHaveLength(1);
  expect(notes.body.data[0].question).toBe('Keep this note after reset');
  expect(notes.body.data[0].answerHtml).toContain('<h3>Keep</h3>');
  expect(notes.body.data[0].answerHtml).toContain('<p>Formatting stays.</p>');

  const saved = await agent.get('/api/saved-questions');
  expect(saved.status).toBe(200);
  expect(saved.body.data).toHaveLength(1);
  expect(saved.body.data[0].question).toBe('Keep this saved question after reset');
  expect(saved.body.data[0].answer.sections.direct).toBe('Stored answer survives reset');

  // They are still private to this user.
  expect((await otherAgent.get('/api/notes')).body.data.some((item: any) => item.question === 'Keep this note after reset')).toBe(false);
  expect((await otherAgent.get('/api/saved-questions')).body.data.some((item: any) => item.question === 'Keep this saved question after reset')).toBe(false);

  // A new edit after reset still works and ownership still holds.
  const edited = await agent.patch(`/api/notes/${notes.body.data[0].id}`).send({ question: 'Edited after reset' });
  expect(edited.status).toBe(200);
  expect(edited.body.data.question).toBe('Edited after reset');
  expect(await Note.countDocuments({ userId: new mongoose.Types.ObjectId(userId) })).toBe(1);
});
