/**
 * Altrex Digital Platform – License Service
 *
 * How it works
 * ────────────
 * 1. Altrex Digital Platform Pvt. Ltd. generates a license JSON payload and signs it
 *    with a 2048-bit RSA private key that never leaves the company.
 * 2. The payload contains product info, additional NVRs, customerId, and optional
 *    machineId (Hardware Fingerprint) to lock the license to a specific server/machine.
 * 3. On every capacity query this service reads ALL *.altrex-license (or *.irm-license)
 *    files from the `licenses/` directory, verifies each RSA signature against the
 *    hard-coded public key, checks Machine ID binding, and SUMS valid addons.
 * 4. Machine binding prevents unauthorized copying of license files between machines.
 * 5. Licenses are PERMANENT — non-expiring once activated.
 */

import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

// ── RSA public key (2048-bit, SPKI/PEM) ──────────────────────────────────────
const ALTREX_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwBGEWN6QUz85JwQ+pJww
N42aSJM/WNXRtDq8rbTRSg+SizM33T3yukC03n7n6Ubp+Ff0lien4no5RByxte0b
YvpVhzcUkRhk1+WbRtCvWqeFxFuQunjnQ759fSZFnkpk29X0DAunFs5SijHlhaVH
dLcXTB0CaD2qBhx7GSZcnmFM3TzG6TD1fPz+u5EU6HamHmp/SowYvGGEzHZue1dd
RQcktwQNuOWNwsIHiUfI6jqUHtHiiQUwSTeIPtbsLQ/AOSUsY+2/RmbdJq4LIsva
Su1bTAeSvx+MEpmu//wwdpgEFA1/TC08/bGMJPxZgJPsM1CAN5cs48PrxcC0m30D
KQIDAQAB
-----END PUBLIC KEY-----`

// ── Constants ─────────────────────────────────────────────────────────────────
export const BASE_NVR_LIMIT = 200
const LICENSE_ADDON_CAPACITY = 100   // each valid license grants exactly +100 NVRs

// ── License payload type ──────────────────────────────────────────────────────
export interface LicensePayload {
  /** Human-readable label – e.g. "Altrex NVR Expansion License" */
  product: string
  /** Extra NVRs this license grants (always 100) */
  additionalNVRs: number
  /** ISO-8601 date string – when this license was issued */
  issuedAt: string
  /** Opaque customer reference (optional, for records) */
  customerId?: string
  /** Sequential license number for this customer, e.g. 1, 2, 3 … */
  licenseNumber?: number
  /** Specific System/Machine Identifier this license is locked to */
  machineId?: string
}

export interface LicenseVerificationResult {
  /** Total NVR capacity (base + sum of all valid license addons) */
  maxNVRs: number
  /** Number of valid license files found */
  licenseCount: number
  /** Whether at least one valid license is active */
  hasValidLicense: boolean
  /** Unique Machine Identifier of this server installation */
  machineId: string
  /** Human-readable status message */
  status: string
}

// ── License directory (cctv-backend/licenses/) ────────────────────────────────
function getLicenseDir(): string {
  // Check process.cwd()/licenses first (standard in Docker container at /app/licenses and local dev at <cwd>/licenses)
  const cwdLicenses = path.join(process.cwd(), 'licenses')
  if (fs.existsSync(cwdLicenses)) {
    return cwdLicenses
  }

  // Fallback to relative path from import.meta.url
  try {
    const __dirname = path.dirname(fileURLToPath(import.meta.url))
    return path.resolve(__dirname, '..', '..', 'licenses')
  } catch {
    return cwdLicenses
  }
}

// ── Machine / System Identifier Generator ──────────────────────────────────────
/**
  Returns a unique, stable System Machine ID (e.g., "ALTREX-8F3A-92B1-C4E5").
  - Can be overridden via environment variable MACHINE_ID.
  - Persisted in licenses/.machine-id so Docker container restarts keep the same ID.
  - Computed from hardware MAC address + hostname + architecture.
 */
export function getMachineId(): string {
  if (process.env.MACHINE_ID && process.env.MACHINE_ID.trim()) {
    return process.env.MACHINE_ID.trim().toUpperCase()
  }

  const licenseDir = getLicenseDir()
  const machineIdFile = path.join(licenseDir, '.machine-id')

  // Check persistent machine-id file
  if (fs.existsSync(machineIdFile)) {
    try {
      const stored = fs.readFileSync(machineIdFile, 'utf8').trim()
      if (stored && stored.length >= 8) {
        return stored.toUpperCase()
      }
    } catch {
      // ignore read error
    }
  }

  let macs: string[] = []
  try {
    const interfaces = os.networkInterfaces()
    for (const name of Object.keys(interfaces)) {
      const ifaceList = interfaces[name]
      if (ifaceList) {
        for (const iface of ifaceList) {
          if (!iface.internal && iface.mac && iface.mac !== '00:00:00:00:00:00') {
            macs.push(iface.mac.toLowerCase())
          }
        }
      }
    }
  } catch {
    // ignore
  }

  macs.sort()
  const rawSeed = [
    os.hostname(),
    os.arch(),
    os.platform(),
    macs.join(','),
  ].join('|')

  const hash = crypto.createHash('sha256').update(rawSeed).digest('hex').substring(0, 16).toUpperCase()
  const formattedId = `ALTREX-${hash.slice(0, 4)}-${hash.slice(4, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}`

  try {
    if (fs.existsSync(licenseDir)) {
      fs.writeFileSync(machineIdFile, formattedId, 'utf8')
    }
  } catch {
    // ignore write error
  }

  return formattedId
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function verifyLicenseFile(filePath: string): LicensePayload | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim()
    const decoded = Buffer.from(raw, 'base64').toString('utf8')
    const { payload, signature } = JSON.parse(decoded) as {
      payload: LicensePayload
      signature: string
    }

    // 1. Verify RSA-SHA256 signature — any tampering invalidates signature
    const verify = crypto.createVerify('SHA256')
    verify.update(JSON.stringify(payload))
    const isValid = verify.verify(ALTREX_PUBLIC_KEY, signature, 'base64')

    if (!isValid) {
      console.warn(`[License] Invalid signature in: ${path.basename(filePath)}`)
      return null
    }

    // 2. Machine ID Binding check — prevent sharing between machines
    if (payload.machineId) {
      const currentMachineId = getMachineId()
      const targetMachine = payload.machineId.trim().toUpperCase()
      const currentMachine = currentMachineId.trim().toUpperCase()

      if (targetMachine !== currentMachine) {
        console.warn(
          `[License] Machine ID mismatch in ${path.basename(filePath)}: Issued for "${payload.machineId}", but this system Machine ID is "${currentMachineId}". License rejected.`
        )
        return null
      }
    }

    // 3. Customer ID Binding check (if system CUSTOMER_ID env variable is set)
    if (payload.customerId && process.env.CUSTOMER_ID) {
      const targetCustomer = payload.customerId.trim().toLowerCase()
      const currentCustomer = process.env.CUSTOMER_ID.trim().toLowerCase()

      if (targetCustomer !== currentCustomer) {
        console.warn(
          `[License] Customer ID mismatch in ${path.basename(filePath)}: Issued for "${payload.customerId}", but system customer is "${process.env.CUSTOMER_ID}". License rejected.`
        )
        return null
      }
    }

    return payload
  } catch (err) {
    console.warn(`[License] Failed to parse ${path.basename(filePath)}:`, err)
    return null
  }
}

// ── Public API ────────────────────────────────────────────────────────────────
/**
  Scans the `licenses/` directory, validates ALL *.altrex-license (and *.irm-license) files,
  checks Machine ID binding, and returns effective NVR capacity.
 */
export function checkLicense(): LicenseVerificationResult {
  const currentMachineId = getMachineId()
  const licenseDir = getLicenseDir()

  if (!fs.existsSync(licenseDir)) {
    return {
      maxNVRs: BASE_NVR_LIMIT,
      licenseCount: 0,
      hasValidLicense: false,
      machineId: currentMachineId,
      status: 'No license directory found. Using base capacity.',
    }
  }

  // Support .altrex-license extension as primary, plus .irm-license for fallback
  const files = fs.readdirSync(licenseDir).filter((f) => f.endsWith('.altrex-license') || f.endsWith('.irm-license'))

  if (files.length === 0) {
    return {
      maxNVRs: BASE_NVR_LIMIT,
      licenseCount: 0,
      hasValidLicense: false,
      machineId: currentMachineId,
      status: 'No license file found. Using base capacity.',
    }
  }

  // Validate every file independently and sum their addons
  let totalAdditionalNVRs = 0
  let validCount = 0

  for (const file of files) {
    const payload = verifyLicenseFile(path.join(licenseDir, file))
    if (payload) {
      totalAdditionalNVRs += LICENSE_ADDON_CAPACITY
      validCount++
      const licLabel = payload.licenseNumber ? ` #${payload.licenseNumber}` : ''
      const boundMachine = payload.machineId ? ` (Bound to Machine ID: ${payload.machineId})` : ''
      console.log(`[License] Valid license${licLabel} loaded from ${file}${boundMachine}`)
    }
  }

  if (validCount === 0) {
    return {
      maxNVRs: BASE_NVR_LIMIT,
      licenseCount: 0,
      hasValidLicense: false,
      machineId: currentMachineId,
      status: 'No valid license found. Using base capacity.',
    }
  }

  const maxNVRs = BASE_NVR_LIMIT + totalAdditionalNVRs
  console.log(`[License] ${validCount} license(s) active on machine ${currentMachineId} — total capacity: ${maxNVRs} NVRs`)

  return {
    maxNVRs,
    licenseCount: validCount,
    hasValidLicense: true,
    machineId: currentMachineId,
    status: `${validCount} license(s) active — capacity: ${maxNVRs} NVRs.`,
  }
}
