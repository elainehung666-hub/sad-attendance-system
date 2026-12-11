// 五個測試帳號。這裡只有信箱與對應關係，密碼在 .env（不進 git）。

export const ACCOUNTS = [
  { key: 'desk', email: 'desk@example.com', role: 'desk', name: '櫃台', passwordEnv: 'TEST_PASSWORD_DESK' },
  { key: 'teacherA', email: 'teacher.a@example.com', role: 'teacher', name: '王大明', passwordEnv: 'TEST_PASSWORD_TEACHER_A',
    link: { table: 'teachers', id: '00000001-0000-4000-8000-000000000001' } },
  { key: 'teacherB', email: 'teacher.b@example.com', role: 'teacher', name: '李美華', passwordEnv: 'TEST_PASSWORD_TEACHER_B',
    link: { table: 'teachers', id: '00000001-0000-4000-8000-000000000002' } },
  { key: 'guardianA', email: 'parent.a@example.com', role: 'guardian', name: '陳媽媽', passwordEnv: 'TEST_PASSWORD_GUARDIAN_A',
    link: { table: 'guardians', id: '00000002-0000-4000-8000-000000000001' } },
  { key: 'guardianB', email: 'parent.b@example.com', role: 'guardian', name: '林爸爸', passwordEnv: 'TEST_PASSWORD_GUARDIAN_B',
    link: { table: 'guardians', id: '00000002-0000-4000-8000-000000000002' } },
];

// 讀取環境變數，缺少時直接說明怎麼補
export function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`.env 缺少 ${name}，請先執行 npm run setup:env`);
  return value;
}
