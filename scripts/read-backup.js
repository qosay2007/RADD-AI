import {readFile,writeFile} from 'node:fs/promises';
import {unpack} from '../operations.js';
if(!process.argv[2]||!process.argv[3]||!process.env.RADD_BACKUP_PASSWORD)throw Error('Provide an input archive, new output path, and RADD_BACKUP_PASSWORD.');
const result=await unpack(await readFile(process.argv[2]),process.env.RADD_BACKUP_PASSWORD);
await writeFile(process.argv[3],JSON.stringify(result,null,2),{mode:0o600,flag:'wx'});
