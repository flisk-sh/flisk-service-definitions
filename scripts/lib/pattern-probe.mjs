// Tries the pattern given as argument the way the validator will use it, through Ajv, on input that makes a bad one
// explode: a repeated character it may loop over, then one it cannot accept. lib/validate.mjs stops this process when it
// takes too long.
import Ajv from 'ajv';

const matches = new Ajv().compile({ type: 'string', pattern: process.argv[2] });
let matched = 0;
for (let code = 32; code < 127; code++) if (matches(`${String.fromCodePoint(code).repeat(40)}\u0000`)) matched += 1;
console.log(matched);
