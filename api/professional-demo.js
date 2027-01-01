export default function handler(req,res){res.setHeader('Cache-Control','no-store');return res.status(410).json({error:'Rota de homologação retirada do domínio oficial.'});}
