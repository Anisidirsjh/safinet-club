const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

const corsHeaders = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (statusCode, body) => ({
  statusCode,
  headers: corsHeaders,
  body: JSON.stringify(body),
});

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }

  if (!supabaseUrl || !supabaseKey) {
    return json(500, { error: 'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY' });
  }

  let payload = {};
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return json(400, { error: 'Bad JSON' });
  }

  const { action } = payload;

  try {
    if (action === 'list_users') {
      const { data, error } = await supabase
        .from('members')
        .select('id, name, role')
        .eq('approved', true)
        .order('name', { ascending: true });

      if (error) return json(500, { error: error.message });
      return json(200, { members: data || [] });
    }

    if (action === 'signup') {
      const name = String(payload.name || '').trim();
      const phone = String(payload.phone || '').trim();
      const pin = String(payload.pin || '').trim();
      if (!name || !pin) return json(400, { error: 'Missing fields' });

      const { error } = await supabase.from('members').insert({
        name,
        phone,
        pin,
        role: 'متدرب',
        approved: false,
      });

      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    const userId = payload.userId;
    const pin = String(payload.pin || '').trim();
    if (!userId || !pin) return json(401, { error: 'Invalid credentials' });

    const { data: actor, error: actorErr } = await supabase
      .from('members')
      .select('*')
      .eq('id', userId)
      .eq('pin', pin)
      .eq('approved', true)
      .single();

    if (actorErr || !actor) return json(401, { error: 'Invalid credentials' });

    const isCoach = actor.role === 'مدرب';

    if (action === 'fetch_all') {
      const { data: settings } = await supabase
        .from('club_settings')
        .select('pack_limit')
        .eq('id', 1)
        .single();

      const packLimit = settings?.pack_limit ?? 8;

      const { data: sessions } = await supabase
        .from('sessions')
        .select('*')
        .order('created_at', { ascending: false });

      if (isCoach) {
        const [membersRes, pendingRes, attRes, subsRes] = await Promise.all([
          supabase.from('members').select('*').eq('approved', true).order('created_at', { ascending: true }),
          supabase.from('members').select('*').eq('approved', false).order('created_at', { ascending: false }),
          supabase.from('attendance').select('*').order('att_date', { ascending: false }),
          supabase.from('subscriptions').select('*').order('month', { ascending: false }),
        ]);

        return json(200, {
          user: { id: actor.id, name: actor.name, phone: actor.phone, role: actor.role },
          packLimit,
          members: membersRes.data || [],
          pending: pendingRes.data || [],
          sessions: sessions || [],
          attendance: attRes.data || [],
          subscriptions: subsRes.data || [],
        });
      }

      const [attRes, subsRes] = await Promise.all([
        supabase.from('attendance').select('*').eq('member_id', actor.id).order('att_date', { ascending: false }),
        supabase.from('subscriptions').select('*').eq('member_id', actor.id).order('month', { ascending: false }),
      ]);

      return json(200, {
        user: { id: actor.id, name: actor.name, phone: actor.phone, role: actor.role },
        packLimit,
        members: [{ id: actor.id, name: actor.name, role: actor.role }],
        pending: [],
        sessions: sessions || [],
        attendance: attRes.data || [],
        subscriptions: subsRes.data || [],
      });
    }

    if (!isCoach) return json(403, { error: 'Coach only' });

    const targetId = payload.targetId || payload.data?.targetId;

    if (action === 'approve_member') {
      const { error } = await supabase.from('members').update({ approved: true }).eq('id', targetId);
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    if (action === 'delete_member') {
      const { error } = await supabase.from('members').delete().eq('id', targetId);
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    if (action === 'edit_member') {
      const m = payload.data?.member || payload.member || {};
      const { error } = await supabase
        .from('members')
        .update({ name: m.name, pin: m.pin, role: m.role })
        .eq('id', targetId || m.id);
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    if (action === 'add_member') {
      const m = payload.data?.member || payload.member || {};
      const { error } = await supabase.from('members').insert({ ...m, approved: true });
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    if (action === 'add_session') {
      const session = payload.data?.session || payload.session || {};
      const { error } = await supabase.from('sessions').insert(session);
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    if (action === 'delete_session') {
      const { error } = await supabase.from('sessions').delete().eq('id', targetId);
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    if (action === 'mark_att') {
      const d = payload.data || {};
      const { error } = await supabase
        .from('attendance')
        .upsert(
          { member_id: d.member_id, att_date: d.att_date, status: d.status },
          { onConflict: 'member_id,att_date' }
        );
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    if (action === 'save_limit') {
      const packLimit = Number(payload.data?.packLimit ?? payload.packLimit ?? 8);
      const { error } = await supabase.from('club_settings').upsert({ id: 1, pack_limit: packLimit });
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    if (action === 'upsert_sub') {
      const subData = payload.subData || payload.data?.subData || {};
      const { error } = await supabase
        .from('subscriptions')
        .upsert(subData, { onConflict: 'member_id,month' });
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    if (action === 'delete_sub') {
      const { error } = await supabase.from('subscriptions').delete().eq('id', targetId);
      if (error) return json(500, { error: error.message });
      return json(200, { ok: true });
    }

    return json(400, { error: 'Unknown action' });
  } catch (err) {
    return json(500, { error: err.message || 'Server error' });
  }
};
