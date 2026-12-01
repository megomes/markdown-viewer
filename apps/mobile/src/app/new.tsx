/**
 * A new note from the widget's "+": made in the capture folder and opened in
 * the editor, already writing, with the Markdown bar, as any note. It stays
 * open and saves itself; the quick capture screen is for what other apps share.
 */

import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { router, Stack } from 'expo-router'
import { createNote, useVault } from '../vault/runtime'
import { colors } from '../ui/theme'

export default function NewNote() {
  const vault = useVault()
  const made = useRef(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    // The catalog has to be loaded before a free name can be picked.
    if (made.current || vault.phase !== 'ready') return
    made.current = true
    createNote(vault.captureFolder)
      .then((id) => router.replace({ pathname: '/note', params: { id, edit: '1' } }))
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)))
  }, [vault.phase, vault.captureFolder])

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: 'Nova nota' }} />
      {problem ? (
        <Text style={styles.message}>Não deu para criar a nota: {problem}</Text>
      ) : (
        <ActivityIndicator style={styles.loading} color={colors.textSecondary} />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bgApp },
  loading: { marginTop: 40 },
  message: { color: colors.textSecondary, fontSize: 15, lineHeight: 22, padding: 20 },
})
