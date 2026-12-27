import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

const json = (statusCode, body) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  },
  body: JSON.stringify(body),
});

async function getMemberById(id) {
  if (!id) return null;
  const { data, error } = await supabase
    .from('members')
    .select('id,name,phone,role,approved,created_at')
    .eq('id', id)
    .single();
  if (error) return null;
  return data;
}

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') {
    return json(200, { ok: true });
  }

  try {
    const cleanPath = (event.path || '')
      .replace(/^\/\.netlify\/functions\/api/, '')
      .replace(/^\/api/, '');
    const method = event.httpMethod;
    const query = event.queryStringParameters || {};
    const body = event.body ? JSON.parse(event.body) : {};

    if (!supabaseUrl || !supabaseKey) {
      return json(500, { error: 'إعدادات Supabase ناقصة في Netlify' });
    }

    // تسجيل الدخول بالرمز PIN
    if (method === 'POST' && cleanPath === '/login') {
      const pin = String(body.pin || '').trim();
      if (!pin) return json(400, { error: 'أدخل الرمز السري' });

      const { data: matches, error } = await supabase
        .from('members')
        .select('id,name,phone,role,approved,created_at')
        .eq('pin', pin);

      if (error) return json(500, { error: error.message });
      if (!matches || matches.length === 0) {
        return json(401, { error: 'الرمز السري غير صحيح' });
      }

      const member = matches[0];
      if (!member.approved) {
        return json(403, { error: 'حسابك بانتظار موافقة المدرب' });
      }

      return json(200, { member });
    }

    // طلب حساب جديد (متدرب)
    if (method === 'POST' && cleanPath === '/register') {
      const name = String(body.name || '').trim();
      const phone = String(body.phone || '').trim();
      const pin = String(body.pin || '').trim();
      if (!name || pin.length < 4) {
        return json(400, { error: 'الاسم ورمز PIN (4 أرقام على الأقل) مطلوبان' });
      }

      const { data, error } = await supabase
        .from('members')
        .insert({ name, phone, pin, role: 'متدرب', approved: false })
        .select('id,name,phone,role,approved,created_at')
        .single();

      if (error) return json(500, { error: error.message });
      return json(201, { member: data });
    }

    // التحقق من هوية المتصل
    const actorId = query.actorId || body.actorId;
    const actor = await getMemberById(actorId);
    if (!actor || !actor.approved) {
      return json(401, { error: 'غير مصرح لك بالوصول' });
    }

    // جلب البيانات حسب الدور
    if (method === 'GET' && cleanPath === '/bootstrap') {
      const { data: settings } = await supabase
        .from('club_settings')
        .select('pack_limit')
        .eq('id', 1)
        .single();

      const { data: sessions } = await supabase
        .from('sessions')
        .select('*')
        .order('id', { ascending: true });

      if (actor.role === 'مدرب') {
        const { data: members } = await supabase
          .from('members')
          .select('id,name,phone,role,approved,created_at')
          .order('created_at', { ascending: true });

        const { data: attendance } = await supabase
          .from('attendance')
          .select('*')
          .order('att_date', { ascending: false });

        const { data: subscriptions } = await supabase
          .from('subscriptions')
          .select('*')
          .order('month', { ascending: false });

        return json(200, {
          actor,
          settings: settings || { pack_limit: 8 },
          members: members || [],
          sessions: sessions || [],
          attendance: attendance || [],
          subscriptions: subscriptions || [],
        });
      }

      // متدرب: بياناته فقط
      const { data: attendance } = await supabase
        .from('attendance')
        .select('*')
        .eq('member_id', actor.id)
        .order('att_date', { ascending: false });

      const { data: subscriptions } = await supabase
        .from('subscriptions')
        .select('*')
        .eq('member_id', actor.id)
        .order('month', { ascending: false });

      return json(200, {
        actor,
        settings: settings || { pack_limit: 8 },
        members: [actor],
        sessions: sessions || [],
        attendance: attendance || [],
        subscriptions: subscriptions || [],
      });
    }

    // صلاحيات المدرب فقط للعمليات التالية
    if (actor.role !== 'مدرب') {
      return json(403, { error: 'هذه العملية مخصصة للمدربين فقط' });
    }

    if (method === 'POST' && cleanPath === '/members') {
      const { name, phone, pin, role } = body;
      const { data, error } = await supabase
        .from('members')
        .insert({
          name: String(name || '').trim(),
          phone: String(phone || '').trim(),
          pin: String(pin || '1234').trim(),
          role: role === 'مدرب' ? 'مدرب' : 'متدرب',
          approved: true,
        })
        .select('id,name,phone,role,approved,created_at')
        .single();
      if (error) return json(500, { error: error.message });
      return json(201, { member: data });
    }

    if (method === 'PATCH' && cleanPath.startsWith('/members/')) {
      const id = cleanPath.replace('/members/', '');
      const patch = {};
      if (typeof body.approved === 'boolean') patch.approved = body.approved;
      if (typeof body.name === 'string') patch.name = body.name.trim();
      if (typeof body.phone === 'string') patch.phone = body.phone.trim();
      if (typeof body.role === 'string') patch.role = body.role;
      if (typeof body.pin === 'string' && body.pin.trim().length >= 4) {
        patch.pin = body.pin.trim();
      }

      const { data, error } = await supabase
        .from('members')
        .update(patch)
        .eq('id', id)
        .select('id,name,phone,role,approved,created_at')
        .single();
      if (error) return json(500, { error: error.message });
      return json(200, { member: data });
    }

    if (method === 'DELETE' && cleanPath.startsWith('/members/')) {
      const id = cleanPath.replace('/members/', '');
      const { error } = await supabase.from('members').delete().eq('id', id);
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    if (method === 'POST' && cleanPath === '/sessions') {
      const { day, time, title } = body;
      const { data, error } = await supabase
        .from('sessions')
        .insert({
          day: String(day || '').trim(),
          time: String(time || '').trim(),
          title: String(title || 'حصة فروسية').trim(),
        })
        .select('*')
        .single();
      if (error) return json(500, { error: error.message });
      return json(201, { session: data });
    }

    if (method === 'DELETE' && cleanPath.startsWith('/sessions/')) {
      const id = cleanPath.replace('/sessions/', '');
      const { error } = await supabase.from('sessions').delete().eq('id', id);
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    if (method === 'POST' && cleanPath === '/attendance') {
      const { att_date, member_id, status } = body;
      const { data, error } = await supabase
        .from('attendance')
        .upsert(
          { att_date, member_id, status },
          { onConflict: 'att_date,member_id' }
        )
        .select('*')
        .single();
      if (error) return json(500, { error: error.message });
      return json(200, { attendance: data });
    }

    if (method === 'POST' && cleanPath === '/subscriptions') {
      const { member_id, month, amount, status } = body;
      const { data, error } = await supabase
        .from('subscriptions')
        .upsert(
          { member_id, month, amount: Number(amount || 0), status },
          { onConflict: 'member_id,month' }
        )
        .select('*')
        .single();
      if (error) return json(500, { error: error.message });
      return json(200, { subscription: data });
    }

    if (method === 'PATCH' && cleanPath === '/settings') {
      const pack_limit = Math.max(1, Number(body.pack_limit || 8));
      const { data, error } = await supabase
        .from('club_settings')
        .upsert({ id: 1, pack_limit }, { onConflict: 'id' })
        .select('pack_limit')
        .single();
      if (error) return json(500, { error: error.message });
      return json(200, { settings: data });
    }

    return json(404, { error: 'المسار غير موجود' });
  } catch (err) {
    return json(500, { error: err.message || 'خطأ في الخادم' });
  }
}
