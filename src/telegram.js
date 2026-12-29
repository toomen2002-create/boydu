export function telegram(token) {
  if (!/^\d+:[\w-]{25,}$/.test(token || '')) throw new Error('Проверьте BOT_TOKEN');
  return async (method, data = {}, file) => {
    let body;
    if (file) {
      body = new FormData();
      for (const [k,v] of Object.entries(data))
        body.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      body.append(file.key, new Blob([file.bytes], {type:file.type}), file.name);
    } else body = JSON.stringify(data);
    let response;
    try {
      response = await fetch('https://api.telegram.org/bot'+token+'/'+method, {
        method:'POST', body, redirect:'error',
        headers:file ? {} : {'Content-Type':'application/json'},
        signal:AbortSignal.timeout(method==='getUpdates' ? 35000 : 7000)
      });
      const result = await response.json();
      if (result.ok) return result.result;
    } catch { /* Never log the fetch URL or response body. */ }
    throw new Error('Telegram '+method+' '+(response?.status || 'недоступен'));
  };
}
