/**
 * Genera la clave privada y el pedido de certificado (CSR) para facturar con ARCA.
 *   yarn arca:csr <CUIT> "<Nombre o razón social>" [alias]
 *
 * Deja dos archivos en api/arca/ (fuera del repositorio):
 *   - eventbox.key: la clave privada. Va en ARCA_KEY y NUNCA se comparte ni se sube.
 *   - eventbox.csr: el pedido que se sube a ARCA para que devuelva el certificado (.crt).
 * Si ya existe una clave, no la pisa (agregá --nueva para generar otra).
 */
import fs from 'fs';
import path from 'path';
import forge from 'node-forge';
import { isValidCuit } from '../utils/companyInput';

/** El sujeto va como PrintableString: sin tildes, ñ ni símbolos raros. */
const printable = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[ñÑ]/g, (c) => (c === 'ñ' ? 'n' : 'N'))
    .replace(/[^A-Za-z0-9 '()+,\-./:=?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const main = () => {
  const args = process.argv.slice(2);
  const force = args.includes('--nueva');
  const [cuitArg, nameArg, aliasArg = 'eventbox'] = args.filter((a) => a !== '--nueva');
  const cuit = String(cuitArg || '').replace(/\D/g, '');
  const name = printable(String(nameArg || ''));
  const alias = printable(aliasArg).replace(/\s/g, '');

  if (!isValidCuit(cuit) || !name) throw new Error('Uso: yarn arca:csr <CUIT> "<Nombre o razón social>" [alias]');

  const dir = path.resolve(__dirname, '../../arca');
  const keyPath = path.join(dir, 'eventbox.key');
  const csrPath = path.join(dir, 'eventbox.csr');
  if (fs.existsSync(keyPath) && !force) {
    throw new Error(`Ya existe ${keyPath}. Si querés otra clave (y otro certificado), agregá --nueva.`);
  }
  fs.mkdirSync(dir, { recursive: true });

  console.log('Generando la clave (RSA 2048)…');
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = keys.publicKey;
  csr.setSubject([
    { name: 'countryName', value: 'AR' },
    { name: 'organizationName', value: name },
    { name: 'commonName', value: alias },
    { name: 'serialNumber', value: `CUIT ${cuit}` },
  ]);
  csr.sign(keys.privateKey, forge.md.sha256.create());

  fs.writeFileSync(keyPath, forge.pki.privateKeyToPem(keys.privateKey), { mode: 0o600 });
  fs.writeFileSync(csrPath, forge.pki.certificationRequestToPem(csr));

  console.log(`
Listo:
  Clave privada:        ${keyPath}   (no la compartas ni la subas a ningún lado)
  Pedido de certificado: ${csrPath}

Sujeto: C=AR, O=${name}, CN=${alias}, serialNumber=CUIT ${cuit}

Seguí con docs/COBROS.md → "ARCA: factura electrónica":
  1. Subí eventbox.csr en ARCA (WSASS para pruebas, o Administración de Certificados Digitales para producción).
  2. Descargá el .crt y guardalo en esta misma carpeta.
  3. Copiá el contenido del .crt a ARCA_CERT y el de eventbox.key a ARCA_KEY en el servidor.`);
};

try {
  main();
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
}
