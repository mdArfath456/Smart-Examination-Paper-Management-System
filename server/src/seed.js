import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { User, Student, Subject, Examination, Registration, Paper } from './models/index.js';
import { nextPaperNo } from './services/workflow.js';

export const SEED_USERS = [
  ['Super Admin', 'superadmin@exam.local', ['SUPER_ADMIN']],
  ['Exam Admin', 'admin@exam.local', ['EXAM_ADMIN']],
  ['Scan Operator', 'operator@exam.local', ['OPERATOR']],
  ['Examiner One', 'examiner1@exam.local', ['EXAMINER']],
  ['Examiner Two', 'examiner2@exam.local', ['EXAMINER']],
  ['Controller', 'controller@exam.local', ['CONTROLLER']],
  ['Auditor', 'auditor@exam.local', ['AUDITOR']],
];

export async function seedUsers(password = config.seedPassword) {
  const hash = await bcrypt.hash(password, 10);
  for (const [name, email, roles] of SEED_USERS) {
    await User.updateOne({ email }, { $setOnInsert: { name, email, roles, passwordHash: hash } }, { upsert: true });
  }
}

export async function seedDemo(studentCount = 30) {
  const subjects = [];
  for (const [code, name] of [['MATH101', 'Mathematics'], ['PHY101', 'Physics'], ['ENG101', 'English']]) {
    subjects.push(await Subject.findOneAndUpdate({ code }, { $setOnInsert: { code, name, maxMarks: 100 } }, { upsert: true, new: true }));
  }
  const exam = await Examination.findOneAndUpdate({ name: 'Demo Term Exam', academicPeriod: '2026-27' },
    { $setOnInsert: { name: 'Demo Term Exam', academicPeriod: '2026-27', centre: 'Main Centre', status: 'ACTIVE' } }, { upsert: true, new: true });
  const students = [];
  for (let i = 1; i <= studentCount; i++) {
    const rollNo = `R${String(i).padStart(4, '0')}`;
    students.push(await Student.findOneAndUpdate({ rollNo }, { $setOnInsert: { rollNo, name: `Student ${i}`, programme: 'B.Sc' } }, { upsert: true, new: true }));
  }
  for (const st of students) for (const su of subjects) {
    const reg = await Registration.findOneAndUpdate({ student: st._id, exam: exam._id, subject: su._id }, { $setOnInsert: {} }, { upsert: true, new: true });
    if (!(await Paper.exists({ registration: reg._id }))) {
      await Paper.create({ paperNo: await nextPaperNo(), registration: reg._id, exam: exam._id, subject: su._id, student: st._id });
    }
  }
  return { exam, subjects, students };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await mongoose.connect(config.mongoUri);
  await mongoose.syncIndexes();
  await seedUsers();
  console.log('Seeded users.');
  if (process.argv.includes('--demo')) { const d = await seedDemo(); console.log(`Demo data: ${d.students.length} students x ${d.subjects.length} subjects`); }
  await mongoose.disconnect();
}
