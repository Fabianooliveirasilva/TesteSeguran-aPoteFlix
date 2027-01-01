// String(valor) lança erro com objetos como {"toString":1}. Só texto é aceito nos campos da API.
export function textField(value) {
  return typeof value === 'string' ? value : '';
}
