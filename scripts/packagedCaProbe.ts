// Built by scripts/check-packaged-deps.mjs the way electron-vite builds the main process (CommonJS, every package
// external) and run inside the packaged app, so the LAN certificate authority is created by the app's own code
// (src/main/tls.ts, with its Reflect metadata shim) from the packages in app.asar.
import { certLibs, createCa } from '../src/main/tls'

export { installReflectMetadata } from '../src/main/reflectMetadata'

const NAME_CONSTRAINTS_OID = '2.5.29.30'

/** Creates a CA exactly as LAN HTTPS does and checks it is a CA with critical name constraints; returns its subject. */
export async function checkCa(): Promise<string> {
  const ca = await createCa()
  const { x509 } = await certLibs()
  const cert = new x509.X509Certificate(ca.certPem)
  if (cert.getExtension(x509.BasicConstraintsExtension)?.ca !== true) throw new Error('the certificate is not a CA')
  if (cert.getExtension(NAME_CONSTRAINTS_OID)?.critical !== true) throw new Error('the CA has no critical name constraints')
  if (!(await cert.verify({ signatureOnly: true }))) throw new Error('the CA signature does not verify')
  return cert.subject
}
