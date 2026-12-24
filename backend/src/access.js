// Níveis de acesso da equipe. "admin" cuida de colaboradores, salários e senhas da LEME; "equipe" usa todo o resto.
const LEADERSHIP = /dire[cç]|s[oó]ci|admin|propriet|dono|dona\b|ceo|gestor|gerente/i;
const PRIVATE_FIELDS = ['salario', 'salario_mensal'];
// O que cada pessoa pode mudar no próprio cadastro sem ser administradora.
const OWN_FIELDS = ['nome', 'usuario', 'email', 'telefone', 'cor', 'senha', 'password'];

export const isAdmin = data => data?.acesso === 'admin';
export const usesWhatsapp = data => isAdmin(data) || data?.whatsapp === true;
export const hidePrivate = data => { const clean = { ...data }; for (const field of PRIVATE_FIELDS) delete clean[field]; return clean; };

// Na primeira vez, quem é da direção vira administrador. Se ninguém for reconhecido, todos continuam com tudo.
export function firstLevels(people) {
  if (people.some(person => person.acesso)) return people.filter(person => !person.acesso).map(person => [person.id, 'equipe']);
  const leaders = people.filter(person => person.active && LEADERSHIP.test(person.cargo || ''));
  const admins = new Set((leaders.length ? leaders : people).map(person => person.id));
  return people.map(person => [person.id, admins.has(person.id) ? 'admin' : 'equipe']);
}

// Devolve o cadastro que pode ser gravado, ou null quando a pessoa não pode mexer nele.
export function allowedChange({ auth, current, payload }) {
  if (auth?.admin) return payload;
  if (!current || String(auth?.colaborador_id || '') !== String(payload.registro_id || payload.id || '')) return null;
  const { senha_hash, password_hash, ...record } = current;
  for (const field of OWN_FIELDS) if (payload[field] !== undefined) record[field] = payload[field];
  return record;
}
