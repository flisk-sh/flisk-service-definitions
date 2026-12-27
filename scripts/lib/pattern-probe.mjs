// Tries the pattern given as argument on input that makes a bad one explode: a repeated character it may loop over, then
// one it cannot accept. lib/validate.mjs stops this process when it takes too long.
const pattern = new RegExp(process.argv[2]);
let matched = 0;
for (let code = 32; code < 127; code++) if (pattern.test(`${String.fromCodePoint(code).repeat(40)}\u0000`)) matched += 1;
console.log(matched);
