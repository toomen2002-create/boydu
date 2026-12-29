import {handle,cleanup} from './bot.js';
import {telegram} from './telegram.js';

export async function maintain(env, api) {
  const expired=await cleanup(env.DB);
  await Promise.allSettled(expired.map(r=>api('sendMessage',{
    chat_id:r.rider,text:'Заказ №'+r.id+' закрыт. За 30 минут водитель не найден. /menu'
  })));
}
export default {
  async fetch(req,env) {
    const path=new URL(req.url).pathname;
    if(path==='/health' && req.method==='GET') return new Response('Бойду');
    if(path!=='/telegram' || req.method!=='POST') return new Response(null,{status:404});
    if(!env.WEBHOOK_SECRET || req.headers.get('X-Telegram-Bot-Api-Secret-Token')!==env.WEBHOOK_SECRET)
      return new Response(null,{status:403});
    if(!env.BOT_TOKEN || !/^[1-9]\d{0,15}$/.test(env.ADMIN_ID)) return new Response(null,{status:503});
    let update;
    try {update=await req.json()} catch {return new Response(null,{status:400})}
    try {
      await handle(update,env,telegram(env.BOT_TOKEN));
      return new Response('ok');
    } catch {return new Response(null,{status:503})}
  },
  async scheduled(_event,env) {await maintain(env,telegram(env.BOT_TOKEN))}
};
