import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import config from '../../src/config';
import { app } from '../../src/index';
import { docxResume } from '../helpers/resume-fixtures';
import { DailySession } from '../../src/modules/sessions/daily-session.model';
import { Question } from '../../src/modules/questions/question.model';
import { QuestionExposure, buildQuestionPlan } from '../../src/modules/questions/personalized-generator';
import { Session } from '../../src/modules/auth/index.model';
import { createSession, hashToken } from '../../src/common/middleware/auth';
import User from '../../src/modules/auth/user.model';
import { ResumeVersion } from '../../src/modules/resume/resume.model';
import Resume from '../../src/modules/resume/resume.model';
import ResumeProfile from '../../src/modules/resume/resume-profile.model';
import InterviewProfile from '../../src/modules/profile/interview-profile.model';
import { resumeService } from '../../src/modules/resume/resume.service';
import { resumeStorage } from '../../src/common/services/resume-storage';
import { deleteUserData } from '../../src/modules/auth/user-data.service';
import DailyRecord from '../../src/modules/calendar/daily-record.model';
import CodingProblem from '../../src/modules/coding/coding-problem.model';
import { seedAllCodingProblems } from '../../src/scripts/seed-coding-questions';
import { seedSystemDesignQuestions } from '../../src/scripts/seed-system-design-questions';
import * as structuredAiModule from '../../src/common/services/structured-ai';

jest.setTimeout(120000);
// Tests run without live AI. Coding questions come only from AI, so coding
// tests stub the AI response; everything else is stored in the base config.
const baseAiConfig = { apiKey: config.ai.apiKey, model: config.ai.model };
const codingProblemFixtures = [
  {
    question: 'Longest substring without repeating characters',
    description: 'Given a string s, find the length of the longest substring that contains no repeated characters. Explain the sliding window invariant and return only the maximum length.',
    pattern: 'sliding window', concepts: ['sliding window', 'hash map'], difficulty: 'MEDIUM',
    constraints: ['0 <= s.length <= 50000'], examples: [{ input: 'abcabcbb', output: '3' }],
    starterCode: 'function lengthOfLongestSubstring(s) {}',
    complexityTime: 'O(n)', complexitySpace: 'O(min(n, alphabet))',
    detailedAnswer: 'Track the left edge of the current window and the last index of every seen character. When a character repeats inside the window, move left to one position after its previous index. The window then holds only distinct characters, and its width is a candidate answer. Each character enters and leaves the window once, so the scan is linear. The map stores at most one entry per distinct character, so space is bounded by the alphabet or n.',
    estimatedAnswerTimeSeconds: 900,
  },
  {
    question: 'Merge k sorted linked lists into one sorted linked list',
    description: 'Given k sorted linked lists, merge them into one sorted linked list and return its head. Describe how a min-heap keeps the next smallest node available without comparing every list at each step.',
    pattern: 'heap', concepts: ['heap', 'linked list'], difficulty: 'MEDIUM',
    constraints: ['0 <= k <= 10000', 'Total nodes <= 10000'],
    examples: [{ input: '[[1,4,5],[1,3,4],[2,6]]', output: '[1,1,2,3,4,4,5,6]' }],
    starterCode: 'function mergeKLists(lists) {}',
    complexityTime: 'O(N log k)', complexitySpace: 'O(k)',
    detailedAnswer: 'Put the head of every non-empty list into a min-heap keyed by node value. Repeatedly pop the smallest node, append it to the result, and push the successor of that node when it exists. The heap always holds at most k nodes, so each pop and push costs log k and the total work is O(N log k) for N nodes. Space is O(k) for the heap plus the output list.',
    estimatedAnswerTimeSeconds: 900,
  },
  {
    question: 'Lowest common ancestor of two nodes in a binary tree',
    description: 'Given the root of a binary tree and two nodes p and q, return their lowest common ancestor. Explain how a single post-order traversal decides which subtree contains both nodes.',
    pattern: 'tree traversal', concepts: ['tree', 'recursion'], difficulty: 'MEDIUM',
    constraints: ['The number of nodes is between 2 and 100000'], examples: [{ input: 'root = [3,5,1,6,2,0,8], p = 5, q = 1', output: '3' }],
    starterCode: 'function lowestCommonAncestor(root, p, q) {}',
    complexityTime: 'O(n)', complexitySpace: 'O(h)',
    detailedAnswer: 'Return the node itself when it matches p or q, and return null for an empty subtree. Recurse into the left and right children. When both calls return a node, the current node is the lowest common ancestor because p and q sit in different subtrees. When only one call returns a node, pass it up to the parent. Every node is visited once, so time is O(n) and recursion depth is O(h) for tree height h.',
    estimatedAnswerTimeSeconds: 900,
  },
];
function stubCodingAI(problems = codingProblemFixtures) {
  config.ai.apiKey = 'fixture-key';
  config.ai.model = 'fixture-model';
  return jest.spyOn(structuredAiModule, 'structuredAIMeta').mockImplementation(async (input: any) => {
    if (input?.purpose !== 'personalized-coding') throw new Error('Unexpected AI call in offline test');
    return {
      provider: config.ai.provider, model: config.ai.model, fallbackUsed: false,
      result: { problems },
    } as any;
  });
}
let db:MongoMemoryServer;
const a=request.agent(app),b=request.agent(app);
let userId:string,versionId:string,sessionId:string,mappingId:string;
const mime='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
test('coding bank seed is valid and repeatable',async()=>{
  try {
    const first=await seedAllCodingProblems();
    expect(first.inserted).toBeGreaterThan(0);
    const rows=await CodingProblem.find({}).lean();
    expect(rows.length).toBe(first.inserted);
    expect(rows.every((p:any)=>p.description && p.frequency && Array.isArray(p.pattern))).toBe(true);
    const second=await seedAllCodingProblems();
    expect(second.inserted).toBe(0);
    expect(second.skipped).toBeGreaterThanOrEqual(first.total);
  } finally {
    // This is a fresh ephemeral MongoMemoryServer used only by this test suite.
    await CodingProblem.deleteMany({});
  }
});
test('system-design seed initializes a reusable bank idempotently',async()=>{
  const first=await seedSystemDesignQuestions();
  expect(first.inserted).toBe(13);
  const second=await seedSystemDesignQuestions();
  expect(second.inserted).toBe(0);
  expect(second.skipped).toBe(13);
  expect(await Question.countDocuments({topic:'System design',isSystemDesign:true,provenance:'CURATED',qualityStatus:'approved'})).toBe(13);
});
test('project deep dives remain available without AI and never assert unconfirmed work',async()=>{
  const previous={key:config.ai.apiKey,model:config.ai.model,fallbackKey:config.ai.fallback.apiKey,fallbackModel:config.ai.fallback.model};
  config.ai.apiKey='';config.ai.model='';config.ai.fallback.apiKey='';config.ai.fallback.model='';
  try {
    const agent=request.agent(app);
    const {userId:tid}=await onboard(agent,'project-fallback@example.test','Java','Portfolio Search');
    expect((await agent.put('/api/profile/preferences').send({
      dailyQuestions:0,codingCount:0,systemDesignCount:0,projectQuestions:2,
    })).status).toBe(200);
    expect((await agent.post('/api/sessions/generate')).status).toBe(200);
    const today=(await agent.get('/api/sessions/today')).body.data;
    const project=today.sections.find((s:any)=>s.type==='project');
    expect(project.totalQuestions).toBe(2);
    expect(project.notes).toBeFalsy();
    expect(project.questions.every((q:any)=>q.isProjectInterview && /Portfolio Search/.test(q.question))).toBe(true);
    expect(await Question.countDocuments({ownerUserId:tid,provenance:'RESUME_DERIVED'})).toBe(2);
  } finally {
    config.ai.apiKey=previous.key;config.ai.model=previous.model;
    config.ai.fallback.apiKey=previous.fallbackKey;config.ai.fallback.model=previous.fallbackModel;
  }
});
test('account data deletion removes only owned GridFS files and chunks',async()=>{
  const owner=new mongoose.Types.ObjectId();
  const key=String(owner)+'/delete.docx';
  const otherKey='other-owner/preserve.docx';
  const bytes=await docxResume('Stored resume');
  await resumeStorage.put(key,bytes,mime);
  await resumeStorage.put(otherKey,bytes,mime);
  const version=await ResumeVersion.create({userId:owner,versionNumber:1,originalFilename:'delete.docx',
    mimeType:mime,fileSize:bytes.length,storageKey:key,storageProvider:'gridfs',checksum:'fixture'});
  await Resume.create({userId:owner,versions:[version._id]});
  await deleteUserData(String(owner));
  await expect(resumeStorage.get(key)).rejects.toThrow('not found');
  expect(await resumeStorage.get(otherKey)).toEqual(bytes);
  await resumeStorage.delete(otherKey);
});
test('profile reset clears practice data while preserving resumes, skills and settings',async()=>{
  const agent=request.agent(app);
  const {userId:resetUserId,version}=await onboard(agent,'profile-reset@example.test','Python','Inventory Platform');
  expect((await agent.put('/api/profile/preferences').send({dailyQuestions:7,difficulty:'hard'})).status).toBe(200);
  const ownedQuestion=await Question.create({ownerUserId:resetUserId,
    question:'How would you isolate mutable state between concurrent Python request handlers?',
    topic:'Python',subtopic:'Concurrency',concepts:['state'],difficulty:'MEDIUM',questionType:'CONCEPTUAL',
    archetype:'CONCEPTUAL',provenance:'USER_CREATED',qualityStatus:'approved'});
  const session=await DailySession.create({userId:resetUserId,sessionDate:new Date(),userDayNumber:1});
  await mongoose.model('SessionQuestion').create({sessionId:session._id,questionId:ownedQuestion._id,
    sectionId:new mongoose.Types.ObjectId(),order:0,questionSnapshot:{question:ownedQuestion.question,
      topic:'Python',subtopic:'Concurrency'}});
  await mongoose.model('QuestionHistory').create({userId:resetUserId,questionId:ownedQuestion._id,sessionId:session._id,
    questionSnapshot:{question:ownedQuestion.question,topic:'TypeScript',subtopic:'Concurrency',difficulty:'MEDIUM',
      questionType:'CONCEPTUAL',provenance:'USER_CREATED'}});
  await QuestionExposure.create({userId:resetUserId,questionId:ownedQuestion._id,normalizedHash:'reset-fixture',
    question:ownedQuestion.question,topic:'Python'});
  await DailyRecord.findOrCreateForDate(new mongoose.Types.ObjectId(resetUserId),new Date());
  const other=await User.create({email:'profile-reset-other@example.test',name:'Other',googleId:'fixture-profile-reset-other',isEmailVerified:true});
  const otherQuestion=await Question.create({ownerUserId:other._id,
    question:'How would you protect shared state when concurrent workers update a Python service?',
    topic:'Python',subtopic:'Concurrency',concepts:['state'],difficulty:'MEDIUM',questionType:'CONCEPTUAL',
    archetype:'CONCEPTUAL',provenance:'USER_CREATED',qualityStatus:'approved'});
  const interviewProfileBefore=await InterviewProfile.findOne({userId:resetUserId}).lean() as any;
  const userBefore=await User.findById(resetUserId).lean() as any;
  const resumeFactsBefore=await ResumeProfile.findOne({userId:resetUserId}).lean() as any;
  const projectIdsBefore=(await mongoose.model('Project').find({userId:resetUserId}).select('_id').lean()).map((p:any)=>String(p._id));
  const curatedBefore=await Question.countDocuments({provenance:'CURATED'});

  expect((await request(app).post('/api/auth/me/reset').send({confirmation:'RESET'})).status).toBe(401);
  const reset=await agent.post('/api/auth/me/reset').send({confirmation:'RESET'});
  expect(reset.status).toBe(200);
  expect(await Resume.countDocuments({userId:resetUserId})).toBe(1);
  expect(await ResumeVersion.countDocuments({userId:resetUserId,_id:version})).toBe(1);
  expect((await agent.get('/api/resume/files/'+version)).status).toBe(200);
  expect(await ResumeProfile.countDocuments({userId:resetUserId})).toBeGreaterThan(0);
  const interviewProfile=await InterviewProfile.findOne({userId:resetUserId}).lean() as any;
  expect(interviewProfile.confirmedSkills).toEqual(interviewProfileBefore.confirmedSkills);
  expect(interviewProfile.onboardingCompleted).toBe(interviewProfileBefore.onboardingCompleted);
  expect(interviewProfile.onboardingCompleted).toBe(true);
  expect((await User.findById(resetUserId).lean() as any).preferences).toEqual(userBefore.preferences);
  const resumeFactsAfter=await ResumeProfile.findOne({userId:resetUserId}).lean() as any;
  expect(resumeFactsAfter.skills).toEqual(resumeFactsBefore.skills);
  expect(resumeFactsAfter.projects).toEqual(resumeFactsBefore.projects);
  expect((await mongoose.model('Project').find({userId:resetUserId}).select('_id').lean()).map((p:any)=>String(p._id))).toEqual(projectIdsBefore);
  expect(interviewProfile.preferences.dailyQuestions).toBe(7);
  expect(interviewProfile.preferences.difficulty).toBe('hard');
  expect(await mongoose.model('Session').countDocuments({userId:resetUserId})).toBeGreaterThan(0);
  expect(await DailySession.countDocuments({userId:resetUserId})).toBe(0);
  expect(await mongoose.model('SessionQuestion').countDocuments({sessionId:session._id})).toBe(0);
  expect(await mongoose.model('QuestionHistory').countDocuments({userId:resetUserId})).toBe(0);
  expect(await QuestionExposure.countDocuments({userId:resetUserId})).toBe(0);
  expect(await DailyRecord.countDocuments({userId:resetUserId})).toBe(0);
  expect(await Question.countDocuments({ownerUserId:resetUserId})).toBe(0);
  expect(await Question.exists({_id:otherQuestion._id,ownerUserId:other._id})).toBeTruthy();
  expect(await Question.countDocuments({provenance:'CURATED'})).toBe(curatedBefore);
  expect((await agent.post('/api/auth/me/reset').send({confirmation:'RESET'})).status).toBe(200);
  expect(await Resume.countDocuments({userId:resetUserId})).toBe(1);
});
test('dashboard practice streak requires a submitted answer, not a calendar entry',async()=>{
  const email='practice-streak@example.test';
  const user=await User.create({email,name:'Candidate',googleId:'fixture-'+email,isEmailVerified:true});
  const agent=request.agent(app);
  agent.set('Cookie',config.auth.cookieName+'='+await createSession(String(user._id)));
  const today=new Date();
  const todayUtc=new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),today.getUTCDate()));
  const yesterday=new Date(todayUtc); yesterday.setUTCDate(yesterday.getUTCDate()-1);
  await DailyRecord.findOrCreateForDate(user._id,todayUtc);
  await DailyRecord.findOrCreateForDate(user._id,yesterday);

  const beforeAnswer=await agent.get('/api/analytics/overview');
  expect(beforeAnswer.status).toBe(200);
  expect(beforeAnswer.body.data.currentStreak).toBe(0);

  const QuestionHistory=mongoose.model('QuestionHistory');
  for(const answerDate of [yesterday,todayUtc]) {
    const answerSubmittedAt=new Date(answerDate); answerSubmittedAt.setUTCHours(12);
    await QuestionHistory.create({userId:user._id,questionId:new mongoose.Types.ObjectId(),
      answer:'I would first clarify the requirements, then explain the trade-offs and validate the design.',
      answerSubmittedAt,status:'ANSWERED',
      questionSnapshot:{question:'How would you approach a production reliability problem?',topic:'Reliability',
        subtopic:'Incidents',difficulty:'MEDIUM',questionType:'CONCEPTUAL',provenance:'CURATED'}});
  }
  const afterAnswer=await agent.get('/api/analytics/overview');
  expect(afterAnswer.status).toBe(200);
  expect(afterAnswer.body.data.currentStreak).toBe(2);
});
async function onboard(agent:any,email:string,skill:string,projectName:string) {
  const user=await User.create({email,name:'Candidate',googleId:'fixture-'+email,isEmailVerified:true});
  agent.set('Cookie',config.auth.cookieName+'='+await createSession(String(user._id)));
  // Local (no-AI) extraction only reads skills after a word like "with".
  // End that phrase at a period so the extracted skill is exactly the topic.
  const upload=await agent.post('/api/resume/upload').attach('file',await docxResume('Candidate resume with '+skill+'. Real professional experience and contact details.'),{filename:'resume.docx',contentType:mime});
  expect(upload.status).toBe(201);
  const version=upload.body.data.resumeVersion.id;
  expect((await agent.post('/api/resume/parse/'+version)).status).toBe(200);
  const extracted=await agent.get('/api/resume/profile');expect(extracted.status).toBe(200);
  expect(extracted.body.data.skills.every((s:any)=>!s.isConfirmed)).toBe(true);
  expect((await agent.put('/api/profile/review').send({
    currentRole:'Professional',skills:extracted.body.data.skills.map((s:any)=>({...s,isConfirmed:true,isRemoved:false})),
    experience:[],projects:[{name:projectName,description:'Built a '+projectName+' during onboarding test.',isConfirmed:true,isRemoved:false}],
  })).status).toBe(200);
  expect((await agent.post('/api/profile/onboarding').send({
    targetRole:'',targetLevel:'Senior',actualExperienceMonths:36,targetCompanies:[],
    difficulty:'medium',dailyPlan:[{title:'Skills',topic:skill,type:'technical',count:1}],
  })).status).toBe(200);
  return {userId:String(user._id),version};
}
beforeAll(async()=>{
  db=await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  await Promise.all(Object.values(mongoose.models).map(model=>model.init()));
});
afterEach(()=>{
  jest.restoreAllMocks();
  config.ai.apiKey = baseAiConfig.apiKey;
  config.ai.model = baseAiConfig.model;
});
afterAll(async()=>{
  await mongoose.disconnect();if(db)await db.stop();
});
test('Google-session user, genuine upload, review and generic-role onboarding',async()=>{
  const result=await onboard(a,'a@example.test','Python','Payments Platform');userId=result.userId;versionId=result.version;
  await onboard(b,'b@example.test','React','Chat Application');
  // Confirmed resume projects materialize as Project records, isolated per user.
  const projectsA=(await a.get('/api/projects')).body.data;
  const projectsB=(await b.get('/api/projects')).body.data;
  expect(projectsA.map((p:any)=>p.name)).toEqual(['Payments Platform']);
  expect(projectsB.map((p:any)=>p.name)).toEqual(['Chat Application']);
  expect(projectsA[0].isVerifiedFromResume).toBe(true);
  // Re-running onboarding updates in place instead of duplicating.
  expect((await a.post('/api/profile/onboarding').send({
    targetRole:'',targetLevel:'Senior',actualExperienceMonths:36,targetCompanies:[],
    difficulty:'medium',dailyPlan:[{title:'Skills',topic:'Python',type:'technical',count:1}],
  })).status).toBe(200);
  expect((await a.get('/api/projects')).body.data).toHaveLength(1);
  expect((await a.get('/api/resume/files/'+versionId)).status).toBe(200);
  expect((await b.get('/api/resume/files/'+versionId)).status).toBe(404);
  expect((await ResumeVersion.findById(versionId))?.storageProvider).toBe('gridfs');
  expect((await a.get('/api/auth/me')).body.data.id).toBe(userId);
  const profile=(await a.get('/api/profile/onboarding')).body.data.profile;
  expect(profile.targetRole).toBe('Professional');expect(profile.targetLevel).toBe('Senior');
  expect(profile.actualExperienceMonths).toBe(36);expect(profile.targetCompanies).toEqual([]);
  const pa=await buildQuestionPlan(userId,'Python',1);
  const pb=(await b.get('/api/auth/me')).body.data.id;
  const planB=await buildQuestionPlan(pb,'React',1);
  expect(JSON.stringify(pa.confirmedFacts)).toContain('Python');
  expect(JSON.stringify(planB.confirmedFacts)).not.toContain('Python');
});
test('onboarding drafts use the selected project description and surface AI failure without filling placeholders',async()=>{
  const previousKey=config.ai.apiKey, previousModel=config.ai.model;
  const requestBody={entryType:'project',entryIndex:0,
    entry:{name:'Payments Platform',description:'Built a payment pipeline using Python and SQL.',technologies:['Python','SQL'],responsibilities:[],achievements:[],technicalClaims:[]},
    questions:[{id:'architectureClaims',kind:'architectureClaims',prompt:'Explain the project architecture.'}]};
  config.ai.apiKey='test-key';config.ai.model='test-model';
  const spy=jest.spyOn(structuredAiModule,'structuredAI').mockImplementation(async(input:any)=>{
    expect(input.context.entry.description).toContain('payment pipeline');
    expect(input.context.resumeExcerpt).toContain('Candidate resume');
    return {answers:[{id:'architectureClaims',draft:'I built a payment pipeline using Python and SQL.'}]} as any;
  });
  try {
    const result=await a.post('/api/profile/onboarding/answer-drafts').send(requestBody);
    expect(result.status).toBe(200);
    expect(result.body.data.answers[0].draft).toContain('payment pipeline');
    spy.mockRejectedValueOnce(new Error('provider unavailable'));
    const failed=await a.post('/api/profile/onboarding/answer-drafts').send(requestBody);
    expect(failed.status).toBe(503);
    expect(failed.body.data?.answers).toBeUndefined();
  } finally { spy.mockRestore();config.ai.apiKey=previousKey;config.ai.model=previousModel; }
});
test('review uses active resume and assigns unique IDs to newly added projects and experience', async()=>{
  const email='resume-review-active@example.test';
  const user=await User.create({email,name:'Candidate',googleId:'fixture-'+email,isEmailVerified:true});
  const agent=request.agent(app);
  agent.set('Cookie',config.auth.cookieName+'='+await createSession(String(user._id)));
  const first=await agent.post('/api/resume/upload').field('name','First').field('createNew','true')
    .attach('file',await docxResume('First resume contains Python and engineering background.'),{filename:'first.docx',contentType:mime});
  const firstVersion=first.body.data.resumeVersion.id;
  expect((await agent.post('/api/resume/parse/'+firstVersion)).status).toBe(200);
  const second=await agent.post('/api/resume/upload').field('name','Second').field('createNew','true')
    .attach('file',await docxResume('Second resume with React. Real engineering background and shipped systems.'),{filename:'second.docx',contentType:mime});
  const secondVersion=second.body.data.resumeVersion.id;
  expect((await agent.post('/api/resume/parse/'+secondVersion)).status).toBe(200);
  const firstFacts=await ResumeProfile.findOne({userId:user._id,resumeVersionId:firstVersion});
  const secondFacts=await ResumeProfile.findOne({userId:user._id,resumeVersionId:secondVersion});
  secondFacts!.skills[0].isConfirmed=true;
  await secondFacts!.save();
  const interviewProfile=await InterviewProfile.findOneAndUpdate({userId:user._id,resumeProfileId:firstFacts!._id},
    {$set:{onboardingCompleted:true,confirmedSkills:['Python']}},{new:true});
  expect((await agent.post('/api/resume/'+second.body.data.resume.id+'/activate')).status).toBe(200);
  expect((await InterviewProfile.findById(interviewProfile!._id))?.onboardingCompleted).toBe(true);
  const regenerated=await resumeService.regenerateInterviewProfile(String(user._id));
  expect(String(regenerated.resumeProfile._id)).toBe(String(secondFacts!._id));
  expect(String(regenerated.interviewProfile.resumeProfileId)).toBe(String(secondFacts!._id));
  expect(regenerated.interviewProfile.confirmedSkills).toEqual(['React']);
  expect((await agent.post('/api/resume/'+first.body.data.resume.id+'/activate')).status).toBe(200);
  expect((await agent.get('/api/profile/onboarding')).body.data.profile.onboardingCompleted).toBe(true);
  expect((await agent.post('/api/resume/'+second.body.data.resume.id+'/activate')).status).toBe(200);
  expect((await agent.get('/api/profile/onboarding')).body.data.profile.onboardingCompleted).toBe(false);

  const submitted={currentRole:'Engineer',skills:[],
    experience:[{company:'New Co',role:'Engineer',responsibilities:[],technologies:[],achievements:[],projectReferences:[],technicalClaims:[]}],
    projects:[{name:'New Project',description:'A project I actually built.',technologies:[],responsibilities:[],architectureClaims:[],features:[],performanceClaims:[],metrics:[],securityClaims:[],technicalDecisions:[]}]};
  const reviewed=await agent.put('/api/profile/review').send(submitted);
  expect(reviewed.status).toBe(200);
  expect(reviewed.body.data.resumeVersionId).toBe(secondVersion);
  expect(reviewed.body.data.experience[0]._id).toMatch(/^[a-f\d]{24}$/i);
  expect(reviewed.body.data.projects[0]._id).toMatch(/^[a-f\d]{24}$/i);
  expect(String((await ResumeProfile.findOne({userId:user._id,resumeVersionId:firstVersion}))?.projects.length)).toBe('0');
  const id=reviewed.body.data.projects[0]._id;
  const duplicate=await agent.put('/api/profile/review').send({...submitted,projects:[{...submitted.projects[0],_id:id},{...submitted.projects[0],_id:id}]});
  expect(duplicate.status).toBe(400);
  expect(duplicate.body.error.message).toBe('Resume entry IDs must be unique and belong to this resume');
  const foreign=await agent.put('/api/profile/review').send({...submitted,projects:[{...submitted.projects[0],_id:'000000000000000000000001'}]});
  expect(foreign.status).toBe(400);
  expect(foreign.body.error.message).toBe('Resume entry IDs must be unique and belong to this resume');
});
test('per-resume profile editor archives facts without touching original uploads', async()=>{
  const email='resume-profile-edit@example.test';
  const user=await User.create({email,name:'Candidate',googleId:'fixture-'+email,isEmailVerified:true});
  const agent=request.agent(app);
  agent.set('Cookie',config.auth.cookieName+'='+await createSession(String(user._id)));
  const upload=await agent.post('/api/resume/upload').field('name','Editable').field('createNew','true')
    .attach('file',await docxResume('Editable resume with Python and genuine engineering experience.'),{filename:'editable.docx',contentType:mime});
  const version=upload.body.data.resumeVersion.id, resumeId=upload.body.data.resume.id;
  await agent.post('/api/resume/parse/'+version);
  const facts=(await agent.get('/api/resume/'+resumeId+'/profile')).body.data;
  facts.skills[0].isConfirmed=true;
  facts.projects=[{name:'Editor project',description:'An authored project.',technologies:['Node.js'],responsibilities:['Built API'],architectureClaims:[],features:[],performanceClaims:[],metrics:[],securityClaims:[],technicalDecisions:[],isConfirmed:true,isRemoved:false}];
  facts.experience=[{company:'Example Co',role:'Engineer',responsibilities:['Built services'],technologies:['Node.js'],achievements:[],projectReferences:[],technicalClaims:[],currentRole:false,isConfirmed:true,isRemoved:false}];
  const saved=await agent.put('/api/resume/'+resumeId+'/profile').send(facts);
  expect(saved.status).toBe(200);
  const after=(await agent.get('/api/resume/'+resumeId+'/profile')).body.data;
  expect(after.projects[0]._id).toMatch(/^[a-f\d]{24}$/i);
  const original=await agent.get('/api/resume/files/'+version);
  expect(original.status).toBe(200);
  const profile=await ResumeProfile.findOne({userId:user._id,resumeVersionId:version});
  const archivedProjectId=profile!.projects[0]._id;
  profile!.projects[0].isRemoved=true; profile!.projects[0].isConfirmed=false; await profile!.save();
  await resumeService.regenerateInterviewProfile(String(user._id));
  expect((await agent.get('/api/projects')).body.data).toHaveLength(0);
  expect((await agent.get('/api/topics/source/project/'+archivedProjectId)).status).toBe(404);
  expect((await agent.get('/api/topics/experience')).body.data).toHaveLength(1);
  profile!.experience[0].isRemoved=true; profile!.experience[0].isConfirmed=false; await profile!.save();
  await resumeService.regenerateInterviewProfile(String(user._id));
  expect((await agent.get('/api/topics/experience')).body.data).toHaveLength(0);
  expect((await agent.get('/api/topics/source/experience/'+profile!.experience[0]._id)).status).toBe(404);
});
test('cross-user resume parsing, settings, admin and CSRF are denied',async()=>{
  expect((await b.post('/api/resume/parse/'+versionId)).status).toBe(404);
  expect((await a.get('/api/admin/questions')).status).toBe(403);
  expect((await a.put('/api/profile/review').set('Origin','https://attacker.test').send({})).status).toBe(403);
  expect((await b.get('/api/resume/profile')).body.data.skills.map((s:any)=>s.name)).not.toContain('Python');
});
test('a private question bank is isolated, and daily sessions are concurrent/idempotent',async()=>{
  await Question.create({ownerUserId:userId,question:'In a Python data processing task, how would you prevent accidental mutation of shared state?',
    topic:'Python',subtopic:'State',concepts:['state'],difficulty:'MEDIUM',questionType:'CONCEPTUAL',
    archetype:'CONCEPTUAL',provenance:'USER_CREATED',qualityStatus:'approved'});
  const privateQ=await Question.findOne({ownerUserId:userId});
  const bBank=await b.get('/api/questions');expect(bBank.body.data.map((q:any)=>q._id)).not.toContain(String(privateQ!._id));
  const responses=await Promise.all([a.post('/api/sessions/generate'),a.post('/api/sessions/generate')]);
  expect(responses.some(r=>r.status===200)).toBe(true);
  expect(responses.every(r=>[200,409].includes(r.status))).toBe(true);
  expect(await DailySession.countDocuments({userId})).toBe(1);
  const today=await a.get('/api/sessions/today');expect(today.status).toBe(200);
  sessionId=today.body.data.sessionId;mappingId=today.body.data.sections[0].questions[0].id;
  expect(today.body.data.sections[0].questions[0].question).toContain('Python');
  expect(await QuestionExposure.countDocuments({userId})).toBe(1);
  expect((await a.get('/api/sessions/today')).body.data.sessionId).toBe(sessionId);
  const firstDay = await a.get('/api/sessions/day/1');
  expect(firstDay.status).toBe(200);
  expect(firstDay.body.data.sessionId).toBe(sessionId);
  expect((await b.get('/api/sessions/'+sessionId)).status).not.toBe(200);
  expect((await b.post('/api/sessions/'+sessionId+'/answers/'+mappingId).send({answer:'An unauthorized answer attempt'})).status).toBe(404);
});
test('feedback, real answer history, evaluation and revision work',async()=>{
  expect((await a.post('/api/feedback/'+sessionId+'/'+mappingId).send({kind:'need_revision'})).status).toBe(200);
  const answer=await a.post('/api/sessions/'+sessionId+'/answers/'+mappingId).send({answer:'I am not sure how this state handling works.'});
  expect(answer.status).toBe(200);expect(answer.body.data.evaluationSource).toBe('heuristic');
  expect(await mongoose.model('QuestionHistory').countDocuments({userId})).toBe(1);
  expect(await mongoose.model('Revision').countDocuments({userId})).toBe(1);
  const today=await a.get('/api/sessions/today');expect(today.body.data.completedQuestions).toBe(1);
  const plan=await buildQuestionPlan(userId,'Python',1);expect(plan.recentPerformance[0].feedback).toBe('need_revision');
});
test('fresh day never repeats an assigned question even if the topic/concept repeats',async()=>{
  await Question.create({ownerUserId:userId,question:'For a Python service, explain how you would isolate mutable state across concurrent worker tasks.',
    topic:'Python',subtopic:'Concurrency',concepts:['state'],difficulty:'MEDIUM',questionType:'CONCEPTUAL',
    archetype:'CONCEPTUAL',provenance:'USER_CREATED',qualityStatus:'approved'});
  const next=new Date(Date.now()+86400000).toISOString();
  expect((await a.post('/api/sessions/generate').send({date:next})).status).toBe(200);
  const exposed=await QuestionExposure.find({userId}).lean();
  expect(exposed).toHaveLength(2);expect(new Set(exposed.map(e=>e.normalizedHash)).size).toBe(2);
  const day3=await a.post('/api/sessions/generate').send({date:new Date(Date.now()+2*86400000).toISOString()});
  expect(day3.status).toBe(200);
  expect(await QuestionExposure.countDocuments({userId})).toBe(2);
});
test('skip resolves a question and regenerate replaces only pending questions',async()=>{
  // Fresh user with a seeded bank so refill has fresh questions to draw from.
  const agent=request.agent(app);
  const {userId:cid}=await onboard(agent,'c@example.test','Go','Inventory Service');
  const goScenarios=[
    'When a Go channel buffer fills while producers outpace consumers, how should the pipeline shed load without deadlocking?',
    'How would you detect and fix a goroutine leak in a Go service that spawns workers per request?',
    'In Go, why can an unbuffered channel cause a producer and consumer to deadlock, and how do you break the cycle?',
    'How would you design graceful shutdown for a Go worker pool processing in-flight jobs from a channel?',
    'When should a Go service prefer a mutex over channels for shared rate-counter state across goroutines?',
    'How could you bound memory usage in a Go fan-out pipeline where one slow consumer stalls every shard?',
    'In Go, how would you propagate cancellation from an HTTP handler cancel into a nested worker hierarchy?',
    'How would you make channel-based retries in Go idempotent when the downstream job may already have run?',
  ];
  for(const q of goScenarios){
    await Question.create({ownerUserId:cid,question:q,
      topic:'Go',subtopic:'Concurrency',concepts:['channels'],difficulty:'MEDIUM',questionType:'CONCEPTUAL',
      archetype:'CONCEPTUAL',provenance:'USER_CREATED',qualityStatus:'approved'});
  }
  await agent.post('/api/sessions/generate');
  let today=await agent.get('/api/sessions/today');
  expect(today.body.data.totalQuestions).toBe(1); // plan count is 1
  const first=today.body.data.sections[0].questions[0];

  // Skip the only question; it counts as resolved with no score impact.
  expect((await agent.post('/api/sessions/'+today.body.data.sessionId+'/questions/'+first.id+'/skip')).status).toBe(200);
  today=await agent.get('/api/sessions/today');
  expect(today.body.data.sections[0].questions[0].status).toBe('skipped');
  expect(today.body.data.completedQuestions).toBe(1);
  expect(today.body.data.averageScore).toBe(0);
  // Double-skip is rejected.
  expect((await agent.post('/api/sessions/'+today.body.data.sessionId+'/questions/'+first.id+'/skip')).status).toBe(409);

  // Raise the daily count to 3 and regenerate: the skipped question stays,
  // and the section refills with fresh questions from the bank.
  expect((await agent.put('/api/profile/preferences').send({dailyQuestions:3})).status).toBe(200);
  expect((await agent.post('/api/sessions/today/regenerate')).status).toBe(200);
  today=await agent.get('/api/sessions/today');
  expect(today.body.data.sections.find((s:any)=>s.type==='technical').totalQuestions).toBe(3);
  expect(today.body.data.sections.find((s:any)=>s.type==='technical').questions.some((x:any)=>x.id===first.id && x.status==='skipped')).toBe(true);
  const answeredTarget=today.body.data.sections.find((s:any)=>s.type==='technical').questions.find((x:any)=>x.status==='pending');

  // Answer one question so the next regenerate must preserve it.
  const answerRes=await agent.post('/api/sessions/'+today.body.data.sessionId+'/answers/'+answeredTarget.id).send({answer:'Channels connect goroutines so the worker pool drains jobs without race conditions.'});
  expect(answerRes.status).toBe(200);

  // Regenerate again: only the remaining pending question is replaced.
  expect((await agent.post('/api/sessions/today/regenerate')).status).toBe(200);
  today=await agent.get('/api/sessions/today');
  const section=today.body.data.sections.find((s:any)=>s.type==='technical');
  const statuses=section.questions.map((x:any)=>x.status);
  expect(statuses.filter((s:string)=>s==='answered')).toHaveLength(1);
  expect(statuses.filter((s:string)=>s==='skipped')).toHaveLength(1);
  expect(statuses.filter((s:string)=>s==='pending')).toHaveLength(1);
  expect(today.body.data.completedQuestions).toBe(2); // answered + skipped
  expect(today.body.data.averageScore).toBeGreaterThan(0);
  // No duplicate exposure rows: fresh questions were never served before.
  const exposed=await QuestionExposure.find({userId:cid}).lean();
  const hashes=exposed.map(e=>e.normalizedHash);
  expect(new Set(hashes).size).toBe(hashes.length);
  // Cross-user guard: another user cannot skip this user's question.
  expect((await b.post('/api/sessions/'+today.body.data.sessionId+'/questions/'+answeredTarget.id+'/skip')).status).toBe(404);
});

test('all four configured sections generate, and regenerated questions reach the calendar',async()=>{
  // Regression: only the first configured section used to be planned, so coding,
  // system design and project settings were silently ignored.
  const agent=request.agent(app);
  const {userId:tid}=await onboard(agent,'d@example.test','Rust','Ledger Service');
  // Coding questions come only from AI now; stub two valid problems for this test.
  stubCodingAI(codingProblemFixtures.slice(0, 2));
  // Seed bank questions per section type so no AI is required in tests. These
  // must be genuinely distinct: near-duplicate wording is (correctly) deduped.
  const bank:[string,string,boolean,string[]][] = [
    ['Rust','technical',false,[
      'How does the borrow checker decide that a mutable reference can no longer outlive its owner?',
      'Explain when a boxed closure beats capturing variables by move in a Rust API.',
      'A worker thread deadlocks only under load. Walk through how you would isolate the cause.',
      'Why can a recursive async function in Rust deadlock, and how do you restructure it?',
      'Compare zero-cost abstraction against a hand-written equivalent for a hot parsing loop.',
      'How would you make a large immutable collection cheap to share across threads?',
      'Explain trait object dispatch and when a generic would be measurably faster.',
      'What breaks when you hold a Mutex guard across an await point, and what is the fix?',
    ]],
    ['System design','system_design',true,[
      'Design a rate limiter that stays accurate while several regions can each add capacity.',
      'How would you shard a write-heavy ledger without losing ordering guarantees per account?',
      'Explain how you make an idempotent payment endpoint safe under client retries.',
      'Choose a consistency model for a leaderboard read by millions but written rarely.',
      'How do you drain connections without dropping in-flight requests during a deploy?',
      'Describe how you detect and break a split brain between two database nodes.',
      'How would you backfill a schema change on a live high-traffic table with no downtime?',
      'Explain backpressure in a queue-based pipeline when one consumer falls behind.',
    ]],
    ['Algorithms','coding',false,[]],
    ['Ledger Service','project',false,[
      'Describe how the ledger records a reversal without mutating historical entries.',
      'Explain how you would reconcile ledger totals against the payment processor daily.',
      'Walk through migrating the ledger schema while preserving audit history.',
      'How would you guarantee exactly-once effects when a ledger write is retried?',
      'Explain the trade-off between storing a running balance and deriving it on read.',
      'How would you design an audit trail that reconstructs every balance change?',
      'Describe how you would handle a correction that spans multiple accounts atomically.',
      'Explain how the ledger supports partial refunds while keeping entries append-only.',
    ]],
  ];
  for (const [topic,type,isFlag,questions] of bank) {
    for (const question of questions) {
      await Question.create({ownerUserId:tid,question,topic,subtopic:type,concepts:[topic],
        difficulty:'MEDIUM',questionType:type==='coding'?'CODING':'CONCEPTUAL',archetype:'CONCEPTUAL',
        provenance:'USER_CREATED',qualityStatus:'approved',isSystemDesign:isFlag});
    }
  }
  // Coding sections draw from the curated CodingProblem bank, not Question.
  for (const [i,title] of ['Longest substring without repeats','Merge k sorted streams',
    'Lowest common ancestor in a tree','Merge overlapping intervals'].entries()) {
    await CodingProblem.create({title,slug:'journey-d-'+i,description:'Solve '+title+' and explain the complexity.',
      difficulty:'medium',pattern:['arrays'],platform:'custom',examples:[{input:'a',output:'a'}],
      isInterviewRelevant:true});
  }
  expect((await agent.put('/api/profile/preferences').send({
    dailyQuestions:4,codingCount:2,systemDesignCount:2,projectQuestions:2 })).status).toBe(200);

  const profile=(await agent.get('/api/profile/preferences')).body.data.preferences;
  expect(profile.dailyQuestions).toBe(4);
  expect((await agent.post('/api/sessions/generate')).status).toBe(200);
  const today=(await agent.get('/api/sessions/today')).body.data;
  const totals=(type:string)=>today.sections.filter((s:any)=>s.type===type)
    .reduce((n:number,s:any)=>n+s.totalQuestions,0);
  expect(totals('technical')).toBe(4);
  expect(totals('coding')).toBe(2);
  expect(totals('system_design')).toBe(2);
  expect(totals('project')).toBe(2);

  // Every generated question is attached to the daily calendar exactly once.
  const dayKey=new Date().toISOString().slice(0,10);
  const record=await DailyRecord.findOne({userId:new mongoose.Types.ObjectId(tid),dateKey:dayKey}).lean();
  expect(record).toBeTruthy();
  const titles=(record as any).entries.map((e:any)=>e.title.trim().toLowerCase());
  expect(titles).toHaveLength(today.totalQuestions);
  expect(new Set(titles).size).toBe(titles.length);

  // Regeneration must also reach the calendar, and must not duplicate entries.
  expect((await agent.put('/api/profile/preferences').send({dailyQuestions:6})).status).toBe(200);
  expect((await agent.post('/api/sessions/today/regenerate')).status).toBe(200);
  const after=(await agent.get('/api/sessions/today')).body.data;
  const regenerated=(await DailyRecord.findOne({userId:new mongoose.Types.ObjectId(tid),dateKey:dayKey}).lean()) as any;
  const regeneratedTitles=regenerated.entries.map((e:any)=>e.title.trim().toLowerCase());
  expect(new Set(regeneratedTitles).size).toBe(regeneratedTitles.length);
  // Replaced questions stay on the calendar as history (per the user's choice) and
  // newly generated ones are appended, so the day accumulates every question
  // ever shown. The initial 10 are all still there, plus the 8 that were new.
  expect(regeneratedTitles.length).toBeGreaterThan(titles.length);
  expect(regeneratedTitles.length).toBe(18);
  for (const q of after.sections.flatMap((s:any)=>s.questions))
    expect(regeneratedTitles).toContain(String(q.question).trim().toLowerCase());
});

test('a coding section that cannot reach its quota reports why instead of dropping it silently',async()=>{
  // Regression: a coding section that cannot fill its quota used to leave no
  // explanation. Coding questions come only from AI; the shortfall must be
  // explained through the session notes.
  const agent=request.agent(app);
  await onboard(agent,'e@example.test','Go','Queue Service');
  // AI returns fewer problems than requested, so the shortfall is real and
  // must be explained through the API.
  stubCodingAI(codingProblemFixtures.slice(0, 3));
  expect((await agent.put('/api/profile/preferences')
    .send({dailyQuestions:1,codingCount:10,systemDesignCount:0,projectQuestions:0})).status).toBe(200);
  expect((await agent.post('/api/sessions/generate')).status).toBe(200);
  const today=(await agent.get('/api/sessions/today')).body.data;
  const detail=(await agent.get('/api/sessions/'+today.sessionId)).body.data;
  const coding=detail.sections.find((s:any)=>s.type==='coding');
  expect(coding).toBeTruthy();
  expect(coding.totalQuestions).toBeGreaterThan(0);
  expect(coding.totalQuestions).toBeLessThan(10);
  // The reason travels with the session so the UI can show it.
  expect(String(coding.notes)).toMatch(/could be generated|No unused coding problems/i);
});

test('sessions expire, bearer tokens cannot authenticate, and logout revokes the cookie',async()=>{
  const token=await createSession(userId);
  expect((await request(app).get('/api/auth/me').set('Authorization','Bearer '+token)).status).toBe(401);
  const first=await request(app).get('/api/auth/me').set('Cookie',config.auth.cookieName+'='+token);
  expect(first.status).toBe(200);
  // A fresh session is not renewed: the browser keeps the same cookie.
  expect(first.headers['set-cookie']).toBeUndefined();
  // A session older than one day is extended and its cookie is refreshed.
  await Session.updateOne({token:hashToken(token)},{$set:{expiresAt:new Date(Date.now()+10*86400000)}});
  const renewed=await request(app).get('/api/auth/me').set('Cookie',config.auth.cookieName+'='+token);
  expect(renewed.status).toBe(200);
  expect(String(renewed.headers['set-cookie'])).toContain(config.auth.cookieName+'='+token);
  expect(String(renewed.headers['set-cookie'])).toContain('Max-Age='+Math.floor(config.auth.sessionDurationMs/1000));
  const stored=await Session.findOne({token:hashToken(token)});
  expect(new Date(stored!.expiresAt).getTime()).toBeGreaterThan(Date.now()+29*86400000);
  await Session.updateOne({token:hashToken(token)},{$set:{expiresAt:new Date(Date.now()-1000)}});
  expect((await request(app).get('/api/auth/me').set('Cookie',config.auth.cookieName+'='+token)).status).toBe(401);
  await a.post('/api/auth/logout');
  expect((await a.get('/api/auth/me')).status).toBe(401);
  expect((await request(app).post('/api/auth/login').send({email:'a@example.test',password:'irrelevant'})).status).toBe(404);
});
