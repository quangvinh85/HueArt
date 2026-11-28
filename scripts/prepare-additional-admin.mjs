// Reads a JSON object from stdin; never pass a password in shell arguments.
// Produces an ignored server-side configuration file containing only its hash.
import {randomBytes,pbkdf2Sync} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
const chunks=[];
for await(const chunk of process.stdin)chunks.push(chunk);
const {username,password}=JSON.parse(Buffer.concat(chunks).toString('utf8'));
if(typeof username!=='string'||!/^[A-Za-z0-9._-]{3,64}$/.test(username))throw new Error('Invalid username');
if(typeof password!=='string'||password.length<12||password.length>128)throw new Error('Password must contain 12–128 characters');
const salt=randomBytes(24),hash='pbkdf2-sha256$100000$'+salt.toString('hex')+'$'+pbkdf2Sync(password,salt,100000,32,'sha256').toString('hex');
await writeFile('.env.additional-admin',`ADDITIONAL_ADMIN_USERNAME=${username}\nADDITIONAL_ADMIN_PASSWORD_HASH='${hash}'\n`,{mode:0o600});
console.log('Saved .env.additional-admin (server-side hash only; do not commit).');
