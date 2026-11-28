import {spawnSync} from 'node:child_process';
const run=spawnSync('npm',['audit','--omit=dev','--json'],{encoding:'utf8',timeout:20000,maxBuffer:4000000});
try{const report=JSON.parse(run.stdout);for(const [name,v] of Object.entries(report.vulnerabilities||{}))if(['high','critical'].includes(v.severity))console.log('Dependency advisory',name,v.range,JSON.stringify(v.fixAvailable));}catch{console.log('Dependency audit report unavailable')}
