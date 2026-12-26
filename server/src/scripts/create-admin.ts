// Creates an administrator, or resets the password of an existing one.
//   npm run create-admin -- <username> <first name> <last name>
import { createStaff, staffDetails, username as usernameRule } from '../accounts.ts';
import { hashPassword, temporaryPassword } from '../auth.ts';
import { connect, migrate, type Db } from '../db.ts';
import { audit } from '../http.ts';

export async function createAdmin(db: Db, username = 'admin', firstName = 'School', lastName = 'Administrator') {
  const existing = await db.get<{ id: number; role: string }>('SELECT id, role FROM users WHERE lower(username) = lower($1)', [username]);
  if (existing && existing.role !== 'admin') throw new Error(`"${username}" already belongs to a ${existing.role}. Choose another username.`);
  const password = temporaryPassword();
  const hash = await hashPassword(password);
  await db.tx(async (t) => {
    if (existing) {
      await t.run('UPDATE users SET password_hash = $1, must_change_password = true, is_active = true WHERE id = $2', [hash, existing.id]);
      await t.run('DELETE FROM sessions WHERE user_id = $1', [existing.id]);
      await t.run('DELETE FROM login_attempts WHERE username = lower($1)', [username]);
    } else {
      await createStaff(t, { ...staffDetails.parse({ firstName, lastName, role: 'admin' }), username: usernameRule.parse(username) }, hash);
    }
    await audit(t, null, 'staff.add', `${existing ? 'Reset' : 'Created'} administrator ${username} from the command line`);
  });
  console.log(`\nAdministrator ${existing ? 'reset' : 'created'}.\n  Username: ${username}\n  Temporary password: ${password}\nYou will choose a new password when you first sign in.`);
}

if (import.meta.main) {
  try {
    const db = connect();
    await migrate(db);
    await createAdmin(db, ...process.argv.slice(2));
    await db.close();
  } catch (err) {
    console.error((err as Error).message || err);
    process.exit(1);
  }
}
