import flag from './flag.js';

const titles = {open:'Ищем машину', taken:'Водитель в пути', arrived:'Машина на месте',
  moving:'В пути', done:'Завершён', cancelled:'Отменён'};
const next = {taken:['arrived','Я на месте'], arrived:['moving','Начать поездку'], moving:['done','Завершить поездку']};
const b = (text,callback_data) => ({text,callback_data});
const menu = [b('В меню','menu')];
const rows = (...inline_keyboard) => ({inline_keyboard});
const back = rows(menu);
const remove = {remove_keyboard:true};
const geo = {keyboard:[[{text:'📍 Моё местоположение',request_location:true}], [{text:'/menu'}]],
  resize_keyboard:true, one_time_keyboard:true};
function address(m) {
  const p=m.location;
  if (p && Number.isFinite(p.latitude) && Math.abs(p.latitude)<=90 &&
    Number.isFinite(p.longitude) && Math.abs(p.longitude)<=180)
    return {latitude:p.latitude, longitude:p.longitude};
  const text=m.text?.trim().replace(/\s+/g,' ');
  if (text && text.length>=3 && text.length<=160 && !text.startsWith('/')) return text;
}
const point = p => typeof p==='string' ? p : p.latitude.toFixed(5)+', '+p.longitude.toFixed(5);
const route = (a,z) => 'Откуда · '+point(a)+'\nКуда · '+point(z);
const rate = id => rows([1,2,3,4,5].map(x=>b(x+' ★','rate:'+id+':'+x)),menu);
export async function handle(update,env,api) {
  const cb=update.callback_query, m=cb?.message || update.message;
  const uid=(cb?.from || m?.from)?.id, aid=Number(env.ADMIN_ID), admin=uid===aid;
  if (!Number.isSafeInteger(uid) || uid<=0 || m?.chat?.type!=='private' || m.chat.id!==uid ||
      !Number.isSafeInteger(update.update_id)) return;
  const stmt=(sql,...args)=>env.DB.prepare(sql).bind(...args);
  const one=(...args)=>stmt(...args).first();
  const all=async(...args)=>(await stmt(...args).all()).results;
  const run=(...args)=>stmt(...args).run();
  const notify=async (id,text,reply_markup=back)=>{
    try {
      await api('sendMessage',{chat_id:id,text,reply_markup,link_preview_options:{is_disabled:true}});
      return true;
    } catch { return false; }
  };
  const say=(...args)=>notify(uid,...args);
  if (cb) await api('answerCallbackQuery',{callback_query_id:cb.id}).catch(()=>{});
  if (!await one('INSERT OR IGNORE INTO handled(id) VALUES(?) RETURNING id',update.update_id)) return;
  try {
    await run('INSERT OR IGNORE INTO profiles(id) VALUES(?)',uid);
    const user=await one('SELECT * FROM profiles WHERE id=?',uid);
    const f=user.changed>Date.now()/1000-1800 ? JSON.parse(user.form) : {};
    const form=(obj={})=>run('UPDATE profiles SET form=?, changed=unixepoch() WHERE id=?',JSON.stringify(obj),uid);
    const text=m.text?.trim() || '';
    const cmd=text.split(/\s/)[0].split('@')[0];
    const action=cb ? cb.data || '' : cmd.startsWith('/') ? cmd.slice(1) : '';
    const [key,idRaw,arg]=action.split(':'), id=Number(idRaw);
    const busy=who=>one('SELECT * FROM rides WHERE closed IS NULL AND (rider=? OR driver=?)',who,who);
    const fare=async()=> (await one('SELECT fare FROM config WHERE id=1')).fare;
    const stale=()=>say('Эта кнопка устарела или действие недоступно.',rows([b('Мой заказ','current')],menu));
    const showMenu=async()=>{
      await form();
      const buttons=[[b('🚕 Заказать такси','order')],[b('Мой заказ','current'),b('Поездки','history')],
        [b('За рулём','driver'),b('Тариф','tariff')],[b('О данных','privacy')]];
      if (admin) buttons.push([b('Управление','admin')]);
      const intro='Бойду · Республика Тыва\n'+(env.LIVE==='yes'?'Куда поедем?':'Тестовый режим. Машина не приедет. Используйте вымышленные адреса.');
      if (key==='start') {
        try {
          return await api('sendPhoto',{chat_id:uid,caption:intro,reply_markup:rows(...buttons)},
            {key:'photo',name:'tyva.png',type:'image/png',bytes:Uint8Array.from(atob(flag),c=>c.charCodeAt(0))});
        } catch { /* text fallback */ }
      }
      if (!cb && f.step) await say('Ввод закрыт.',remove);
      return say(intro,rows(...buttons));
    };
    const card=async (r,to)=>{
      const driver=r.driver===to, passenger=r.rider===to;
      if (!driver && !passenger) return;
      const lines=['Бойду · №'+r.id+' · '+titles[r.state],r.fare+' ₽ · расчёт с водителем'];
      const buttons=[];
      if (!r.closed) {
        const a=JSON.parse(r.pickup), z=JSON.parse(r.destination);
        lines.push(route(a,z));
        if (driver) {
          const points=[];
          for (const [label,p] of [['Подача',a],['Назначение',z]]) {
            if (typeof p!=='string') points.push({text:label+' ↗',url:'https://www.openstreetmap.org/?mlat='+p.latitude+'&mlon='+p.longitude+'#map=17/'+p.latitude+'/'+p.longitude});
          }
          if (points.length) buttons.push(points);
          buttons.push([b(next[r.state][1],next[r.state][0]+':'+r.id)]);
        } else if (r.driver) {
          const car=await one('SELECT car FROM profiles WHERE id=?',r.driver);
          lines.push('🚘 '+car.car);
        }
        if (r.driver) buttons.push([b('Написать '+(driver?'пассажиру':'водителю'),'chat:'+r.id)]);
        if (r.state!=='moving') buttons.push([b('Отменить заказ','cancel:'+r.id)]);
        buttons.push([b('Обновить','current')]);
      }
      if (r.state==='done' && passenger && !r.stars)
        return notify(to,lines.join('\n')+'\nОцените поездку',rate(r.id));
      return notify(to,lines.join('\n'),rows(...buttons,menu));
    };
    const offer=(driver,r)=>notify(driver,'Свободный заказ №'+r.id+' · '+r.fare+
      ' ₽\nМаршрут откроется после принятия.',rows([b('Принять','take:'+r.id)],[b('Все заказы','queue')]));
    const queue=async()=>{
      if (user.access!=='approved' || !user.online) return say('Сначала выйдите на линию.',rows([b('За рулём','driver')],menu));
      const orders=await all("SELECT id,fare FROM rides WHERE state='open' AND rider<>? ORDER BY id LIMIT 8",uid);
      return say(orders.length?'Выберите заказ. Адреса откроются после принятия.':'Свободных заказов пока нет.',
        rows(...orders.map(r=>[b('Принять №'+r.id+' · '+r.fare+' ₽','take:'+r.id)]),[b('Обновить','queue')],menu));
    };
    if (['start','menu','help','reset'].includes(key)) return await showMenu();
    if (key==='id') return await say('Ваш Telegram ID · '+uid);
    if (key==='privacy') return await say('В базе хранятся Telegram ID, анкета водителя, статусы, суммы и оценки. Адреса получает назначенный водитель. При закрытии заказа маршрут стирается из рабочей таблицы. Сообщения остаются в Telegram. Не отправляйте документы и платёжные данные. /erase удалит ваш профиль и обезличит историю после завершения заказа.');
    if (key==='current') {
      const r=await busy(uid);
      return await (r ? card(r,uid) : say('Активного заказа нет.',rows([b('Заказать такси','order')],menu)));
    }
    if (key==='history') {
      const list=await all('SELECT * FROM rides WHERE rider=? OR driver=? ORDER BY id DESC LIMIT 10',uid,uid);
      const unrated=list.filter(x=>x.rider===uid && x.state==='done' && !x.stars);
      return await say(list.map(r=>'№'+r.id+' · '+(r.rider===uid?'Пассажир':'Водитель')+' · '+titles[r.state]+' · '+r.fare+' ₽'+(r.stars?' · '+r.stars+' ★':'')).join('\n') || 'Список поездок пуст.',
        rows(...unrated.map(r=>[b('Оценить №'+r.id,'stars:'+r.id)]),menu));
    }
    if (key==='tariff') return await say('Фиксированная цена поездки · '+await fare()+' ₽. Оплата водителю. Бот не списывает деньги.');
    if (key==='order') {
      if (await busy(uid)) return await stale();
      if (user.online) return await say('Сначала завершите смену.',rows([b('За рулём','driver')],menu));
      await form({step:'pickup'});
      return await say('1 из 2 · Откуда забрать?\nНапишите адрес или отправьте точку. Адреса увидит назначенный водитель. Для выхода введите /menu.',geo);
    }
    if (key==='confirm') {
      if (f.step!=='check' || f.token!==idRaw) return await stale();
      const r=await one(`INSERT OR IGNORE INTO rides(draft,rider,pickup,destination,fare)
        SELECT ?,?,?,?,fare FROM config WHERE id=1 AND fare=?
        AND NOT EXISTS(SELECT 1 FROM rides WHERE driver=? AND closed IS NULL)
        AND EXISTS(SELECT 1 FROM profiles WHERE id=? AND online=0 AND json_extract(form,'$.token')=?)
        RETURNING *`,f.token,uid,JSON.stringify(f.a),JSON.stringify(f.z),f.price,uid,uid,f.token);
      await form();
      if (!r) return await say('Проверьте текущий заказ и тариф. Если цена изменилась, оформите поездку заново.',rows([b('Мой заказ','current')],menu));
      const drivers=await all(`SELECT id FROM profiles WHERE online=1 AND access='approved' AND id<>?
        AND NOT EXISTS(SELECT 1 FROM rides WHERE driver=profiles.id AND closed IS NULL)
        ORDER BY id LIMIT 12`,uid);
      const replies=await Promise.all(drivers.map(d=>offer(d.id,r)));
      if (!replies.some(Boolean)) await say('Пока нет доступных водителей. Заявка попадёт в список при выходе водителя на линию.');
      return await card(r,uid);
    }
    if (key==='take' && Number.isSafeInteger(id)) {
      const r=await one(`UPDATE OR IGNORE rides SET state='taken',driver=?
        WHERE id=? AND state='open' AND rider<>?
        AND EXISTS(SELECT 1 FROM profiles WHERE id=? AND online=1 AND access='approved')
        AND NOT EXISTS(SELECT 1 FROM rides WHERE rider=? AND closed IS NULL) RETURNING *`,uid,id,uid,uid,uid);
      if (!r) return await stale();
      await Promise.all([card(r,uid),card(r,r.rider)]);
      return;
    }
    if (['arrived','moving','done','cancel'].includes(key) && Number.isSafeInteger(id)) {
      const cancel=key==='cancel', closing=cancel || key==='done';
      const prev={arrived:'taken',moving:'arrived',done:'moving'}[key];
      const where=cancel ? "state IN ('open','taken','arrived') AND (rider=? OR driver=? OR ?=1)" : 'state=? AND driver=?';
      const r=await one(`UPDATE rides SET state=?${closing?',closed=unixepoch(),pickup=NULL,destination=NULL':''}
        WHERE id=? AND ${where} RETURNING *`,cancel?'cancelled':key,id,...(cancel?[uid,uid,Number(admin)]:[prev,uid]));
      if (!r) return await stale();
      await Promise.all([card(r,r.rider),r.driver && card(r,r.driver)]);
      if (admin && uid!==r.rider && uid!==r.driver) await say('Заявка отменена.');
      return;
    }
    if (key==='chat') {
      const r=await busy(uid);
      if (r?.id!==id || !r.driver) return await stale();
      await form({step:'chat',id});
      return await say('Введите одно сообщение до 400 знаков. /menu для отмены.',remove);
    }
    if (key==='stars' && Number.isSafeInteger(id)) return await say('Оцените заказ №'+id,rate(id));
    if (key==='rate' && Number.isSafeInteger(id) && /^[1-5]$/.test(arg)) {
      const ok=await one("UPDATE rides SET stars=? WHERE id=? AND rider=? AND state='done' AND stars IS NULL RETURNING id",Number(arg),id,uid);
      return await (ok?say('Спасибо за оценку!'):stale());
    }
    if (key==='driver') {
      if (user.access==='blocked') return await say('Доступ водителя приостановлен администратором.');
      if (user.access==='pending') return await say('Заявка на проверке.');
      if (user.access==='none') return await say('Чтобы получать заказы, заполните анкету. Администратор проверит её перед первой сменой.',rows([b('Заполнить анкету','apply')],menu));
      const d=await one("SELECT count(*) AS trips, sum(fare) AS total, round(avg(stars),1) AS rating FROM rides WHERE driver=? AND state='done'",uid);
      return await say([user.car,user.online?'На линии':'Вне смены','Поездок · '+d.trips+'   Сумма · '+(d.total||0)+' ₽','Рейтинг · '+(d.rating||'пока нет оценок')].join('\n'),
        rows([user.online?b('Завершить смену','off'):b('Выйти на линию','on')],[b('Свободные заказы','queue'),b('Мой заказ','current')],menu));
    }
    if (key==='apply' && user.access==='none') {
      await form({step:'car'});
      return await say('Введите имя, марку, цвет и номер автомобиля в одной строке. Эти сведения увидят администратор и ваш пассажир. Фото документов не нужны. /menu для отмены.',remove);
    }
    if (key==='on' || key==='off') {
      const ok=await one(`UPDATE profiles SET online=? WHERE id=? AND access='approved'
        AND NOT EXISTS(SELECT 1 FROM rides WHERE (driver=? OR rider=?) AND closed IS NULL) RETURNING id`,Number(key==='on'),uid,uid,uid);
      if (!ok) return await stale();
      user.online=Number(key==='on');
      return await (user.online?queue():say('Смена завершена.'));
    }
    if (key==='queue') return await queue();
    const review=d=>[b('Одобрить №'+d.id,'approve:'+d.id+':'+d.revision),b('Отклонить','deny:'+d.id+':'+d.revision)];
    if (key==='admin' && admin) {
      const s=await one(`SELECT count(*) AS total, sum(state='done') AS done, sum(closed IS NULL) AS active,
        sum(CASE WHEN state='done' THEN fare ELSE 0 END) AS amount FROM rides`);
      const n=await one("SELECT count(*) AS n FROM profiles WHERE access='pending'");
      await form();
      return await say('Бойду · Управление\nЗаказов · '+s.total+'  Активных · '+(s.active||0)+'\nЗавершено · '+(s.done||0)+'  На сумму · '+(s.amount||0)+' ₽\nТариф · '+await fare()+' ₽',
        rows([b('Анкеты · '+n.n,'pending'),b('Водители','staff')],[b('Изменить цену','price'),b('Заказы','dispatch')],menu));
    }
    if (key==='pending' && admin) {
      const drivers=await all("SELECT * FROM profiles WHERE access='pending' ORDER BY id LIMIT 5");
      for (const d of drivers) await say('Заявка №'+d.id+'\n'+d.car,rows(review(d)));
      return await say(drivers.length?'После проверки обновите список.':'Заявок нет.',rows([b('Обновить','pending'),b('Управление','admin')]));
    }
    if (key==='staff' && admin) {
      const list=await all("SELECT * FROM profiles WHERE access IN ('approved','blocked') AND id>? ORDER BY id LIMIT 9",id||0);
      const people=list.slice(0,8);
      return await say(people.length?'Выберите действие. При активной поездке сначала дождитесь её окончания.':'Список пуст.',
        rows(...people.map(d=>[b((d.access==='approved'?'Отключить · ':'Вернуть · ')+d.car.slice(0,32),
          (d.access==='approved'?'block:':'allow:')+d.id+':'+d.revision)]),
        [list.length>8?b('Дальше','staff:'+people.at(-1).id):b('С начала','staff'),b('Управление','admin')]));
    }
    if (admin && ['approve','deny','allow','block'].includes(key) && Number.isSafeInteger(id) && /^\d+$/.test(arg)) {
      const [from,to]={approve:['pending','approved'],deny:['pending','none'],block:['approved','blocked'],allow:['blocked','approved']}[key];
      const d=await one(`UPDATE profiles SET access=?, online=0, revision=revision+1, car=CASE WHEN ?='none' THEN NULL ELSE car END
        WHERE id=? AND access=? AND revision=? AND NOT EXISTS(SELECT 1 FROM rides WHERE driver=? AND closed IS NULL) RETURNING id`,to,to,id,from,Number(arg),id);
      if (!d) return await stale();
      await notify(id,{approved:'Вы допущены к заказам. Выйдите на линию в разделе «За рулём».',none:'Анкета отклонена. Можно подать новую.',blocked:'Доступ приостановлен.'}[to]);
      return await say('Изменения сохранены.',rows([b('Управление','admin')]));
    }
    if (admin && key==='dispatch') {
      const orders=await all('SELECT * FROM rides WHERE closed IS NULL AND id>? ORDER BY id LIMIT 9',id||0);
      const visible=orders.slice(0,8);
      return await say(visible.map(r=>'№'+r.id+' · '+titles[r.state]+' · '+r.fare+' ₽').join('\n')||'Активных заказов нет.',
        rows(...visible.filter(r=>r.state!=='moving').map(r=>[b('Отменить №'+r.id,'cancel:'+r.id)]),
        [orders.length>8?b('Дальше','dispatch:'+visible.at(-1).id):b('Обновить','dispatch'),b('Управление','admin')]));
    }
    if (admin && key==='price') {
      await form({step:'price'});
      return await say('Введите фиксированную цену поездки в рублях от 1 до 99999.',remove);
    }
    if (key==='erase') return await say('Удалить профиль и отвязать поездки от него? Это действие необратимо.',rows([b('Удалить мой профиль','forget')],menu));
    if (key==='forget') {
      const gone=await one(`DELETE FROM profiles WHERE id=? AND NOT EXISTS(
        SELECT 1 FROM rides WHERE closed IS NULL AND (driver=? OR rider=?)) RETURNING id`,uid,uid,uid);
      return await say(gone?'Профиль удалён. История отвязана.':'Сначала закройте текущую поездку.',remove);
    }
    if (action) return await stale();
    if (f.step==='pickup' || f.step==='destination') {
      const p=address(m);
      if (!p) return await say('Отправьте точку или адрес от 3 до 160 знаков.',geo);
      if (f.step==='pickup') {
        await form({step:'destination',a:p});
        return await say('2 из 2 · Куда едем? Укажите адрес или точку на карте.',geo);
      }
      if (JSON.stringify(p)===JSON.stringify(f.a)) return await say('Точки совпадают. Укажите другой пункт назначения.',geo);
      const price=await fare(), token=crypto.randomUUID();
      await form({step:'check',a:f.a,z:p,price,token});
      await say('Проверьте маршрут',remove);
      return await say(route(f.a,p)+'\nСтоимость · '+price+' ₽\n'+(env.LIVE==='yes'?'Оплата водителю.':'Тестовая поездка. Машина не приедет.'),
        rows([b('Подтвердить · '+price+' ₽','confirm:'+token)],[b('Изменить','order'),b('Отмена','menu')]));
    }
    if (f.step==='car' && user.access==='none') {
      if (text.length<8 || text.length>100) return await say('Анкета должна содержать от 8 до 100 знаков.',remove);
      const d=await one(`UPDATE profiles SET car=?,access='pending',revision=revision+1,form='{}'
        WHERE id=? AND access='none' RETURNING *`,text.replace(/\s+/g,' '),uid);
      if (!d) return await stale();
      await notify(aid,'Анкета водителя №'+uid+'\n'+d.car,rows(review(d)));
      return await say('Анкета сохранена. Ожидайте проверки.');
    }
    if (f.step==='price' && admin) {
      if (!/^[1-9]\d{0,4}$/.test(text)) return await say('Укажите целое число от 1 до 99999.',remove);
      await run('UPDATE config SET fare=? WHERE id=1',Number(text));
      await form();
      return await say('Новая цена · '+text+' ₽. Она применяется к новым заказам.',rows([b('Управление','admin')]));
    }
    if (f.step==='chat') {
      if (!text || text.length>400) return await say('Введите от 1 до 400 знаков.',remove);
      await form();
      const r=await busy(uid);
      if (!r || r.id!==f.id || !r.driver) return await stale();
      const sent=await notify(uid===r.driver?r.rider:r.driver,'Сообщение по заказу №'+r.id+'\n\n'+text,rows([b('Ответить','chat:'+r.id),b('Заказ','current')]));
      return await say(sent?'Сообщение передано.':'Доставить сообщение не удалось.',rows([b('К заказу','current')]));
    }
    return await say('Откройте главное меню, чтобы начать.');
  } catch (error) {
    await run('DELETE FROM handled WHERE id=?',update.update_id);
    throw error;
  }
}

export async function cleanup(db) {
  await db.prepare("DELETE FROM handled WHERE ts<unixepoch()-172800").run();
  await db.prepare("UPDATE profiles SET form='{}' WHERE form<>'{}' AND changed<unixepoch()-1800").run();
  const expired=await db.prepare(`UPDATE rides SET state='cancelled',closed=unixepoch(),pickup=NULL,destination=NULL
    WHERE state='open' AND created<unixepoch()-1800 AND id IN (
    SELECT id FROM rides WHERE state='open' AND created<unixepoch()-1800 LIMIT 10) RETURNING rider,id`).all();
  return expired.results;
}
