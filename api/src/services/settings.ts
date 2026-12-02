import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { HttpError } from '../utils/http';
import { isValidCuit } from '../utils/companyInput';

/**
 * Configuración de SRV que se edita desde el Panel SRV (tabla "PlatformSetting", clave → JSON).
 * Hoy: la cuenta a la que las empresas transfieren el abono y cómo se arma el cobro del mes.
 */

export interface TransferAccount {
  /** Alias CBU/CVU (6 a 20 caracteres: letras, números, puntos y guiones). */
  alias: string;
  holder: string | null;
  cuit: string | null;
  bank: string | null;
  /** CBU o CVU, 22 dígitos. */
  cbu: string | null;
}

export interface BillingSettings {
  transfer: TransferAccount | null;
  /** Armar solo el cobro del mes el día de cobro (BILLING_CHARGE_DAY). */
  autoCharges: boolean;
  /** Emitir la factura en ARCA al armar el cobro (si ARCA está configurado). */
  autoInvoice: boolean;
  /**
   * Mandar a las empresas los mails del cobro y de pago recibido. Apagado (lo normal hasta que SRV lo
   * active): a las empresas no les llega ningún mail de cobros.
   */
  notifyCompanies: boolean;
  /** Mail de SRV que recibe cada uno de esos avisos (con el interruptor apagado, es el único que lo recibe). */
  notifyCopyTo: string | null;
}

const DEFAULTS: BillingSettings = { transfer: null, autoCharges: true, autoInvoice: true, notifyCompanies: false, notifyCopyTo: null };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const read = async <T>(key: string): Promise<T | null> => {
  const [row] = await sequelize.query<{ value: T }>('SELECT value FROM "PlatformSetting" WHERE key = :key', {
    replacements: { key },
    type: QueryTypes.SELECT,
  });
  return row?.value ?? null;
};

const write = async (key: string, value: unknown, userId: number | null) => {
  await sequelize.query(
    `INSERT INTO "PlatformSetting" (key, value, "updatedBy", "updatedAt") VALUES (:key, CAST(:value AS jsonb), :userId, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, "updatedBy" = EXCLUDED."updatedBy", "updatedAt" = now()`,
    { replacements: { key, value: JSON.stringify(value), userId } },
  );
};

export const getBillingSettings = async (): Promise<BillingSettings> => ({ ...DEFAULTS, ...((await read<BillingSettings>('billing')) ?? {}) });

const clean = (value: unknown, max: number) => String(value ?? '').trim().slice(0, max) || null;

/** Valida y guarda lo que manda el Panel SRV. */
export const saveBillingSettings = async (body: Record<string, unknown>, userId: number) => {
  const t = (body.transfer ?? {}) as Record<string, unknown>;
  const alias = String(t.alias ?? '').trim();
  const cuit = clean(t.cuit, 13)?.replace(/\D/g, '') || null;
  const cbu = clean(t.cbu, 30)?.replace(/\D/g, '') || null;

  if (alias && !/^[a-zA-Z0-9.-]{6,20}$/.test(alias)) {
    throw new HttpError(400, 'El alias no es válido.', { alias: 'De 6 a 20 caracteres: letras, números, puntos y guiones.' });
  }
  if (cuit && !isValidCuit(cuit)) throw new HttpError(400, 'El CUIT del titular no es válido.', { cuit: 'CUIT inválido.' });
  if (cbu && !/^\d{22}$/.test(cbu)) throw new HttpError(400, 'El CBU/CVU tiene que tener 22 dígitos.', { cbu: '22 dígitos.' });
  const copyTo = clean(body.notifyCopyTo, 160)?.toLowerCase() ?? null;
  if (copyTo && !EMAIL.test(copyTo)) throw new HttpError(400, 'El mail para las copias no es válido.', { notifyCopyTo: 'Mail inválido.' });

  const settings: BillingSettings = {
    transfer: alias ? { alias, holder: clean(t.holder, 120), cuit, bank: clean(t.bank, 80), cbu } : null,
    autoCharges: body.autoCharges !== false,
    autoInvoice: body.autoInvoice !== false,
    // Solo se activa si el Panel lo manda explícitamente: nunca por omisión.
    notifyCompanies: body.notifyCompanies === true,
    notifyCopyTo: copyTo,
  };
  await write('billing', settings, userId);
  return settings;
};
