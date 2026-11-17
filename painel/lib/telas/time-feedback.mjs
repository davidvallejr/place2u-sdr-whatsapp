// Arquivos de retorno do time (painel/dados): auditoria das respostas e respostas às dúvidas sem base. O Oráculo lê os dois (blocoDoTime).
import fs from 'node:fs';
import path from 'node:path';
import { DADOS_DIR } from '../oraculo.mjs';
export const ARQ = { auditoria: path.join(DADOS_DIR, 'auditoria.jsonl'), respostas: path.join(DADOS_DIR, 'respostas-conhecimento.jsonl') };
export function ler(arq) { try { return fs.readFileSync(arq, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } }
export function gravar(arq, obj) { fs.mkdirSync(DADOS_DIR, { recursive: true }); fs.appendFileSync(arq, JSON.stringify({ t: new Date().toISOString(), ...obj }) + '\n'); }
export const limpar = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
