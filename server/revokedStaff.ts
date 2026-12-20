// Owner-requested staff revocations. Keep this check in both hosting paths.
export const isRevokedStaff=(username:unknown)=>typeof username==='string'&&username.trim().toLowerCase()==='thanhfab';
