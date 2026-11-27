import express from 'express';
const app=express();
app.disable('x-powered-by');
app.use(express.static('public'));
app.get('/health',(_,res)=>res.json({status:'ok',stage:'landing-page'}));
app.listen(process.env.PORT||3000,'0.0.0.0');
