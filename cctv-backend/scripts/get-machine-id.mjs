#!/usr/bin/env node
/**
 * Utility script to display the server's unique System Machine ID.
 *
 * Usage:
 *   node scripts/get-machine-id.mjs
 */

import { getMachineId } from '../dist/services/license.service.js'

try {
  const machineId = getMachineId()
  console.log(`\n======================================================`)
  console.log(`  SYSTEM MACHINE IDENTIFIER: ${machineId}`)
  console.log(`======================================================`)
  console.log(`  Provide this Machine ID to Altrex Digital Platform`)
  console.log(`  when requesting an NVR expansion license.\n`)
} catch (err) {
  console.error('Failed to retrieve machine ID:', err)
}
