export function getChangeSummary({ old, updated, fieldsToMatch }) {
	const getMessage = (message) => {
		if (typeof message !== 'boolean') {
			return message
		}
		return message ? 'enabled' : 'disabled'
	}

	const getValue = (obj, field) => {
		if (!field.includes('.')) {
			return obj[field]
		}
		const [parent, child] = field.split('.')
		return obj[parent] ? obj[parent][child] : undefined
	}

	const getField = (field) => field.split('.').pop()

	const areArraysEqual = (arr1, arr2) =>
		Array.isArray(arr1) &&
		Array.isArray(arr2) &&
		arr1.length === arr2.length &&
		arr1.every((item) => arr2.includes(item))

	return (
		fieldsToMatch
			.map((field) => {
				const oldValue = getValue(old, field)
				const updatedValue = getValue(updated, field)

				if (Array.isArray(oldValue) || Array.isArray(updatedValue)) {
					const oldLength = oldValue?.length || 0
					const newLength = updatedValue?.length || 0

					if (areArraysEqual(oldValue, updatedValue)) return null

					return oldLength === newLength
						? `"${getField(field)}" emails updated.`
						: `"${getField(field)}" count changed from "${oldLength}" to "${newLength}".`
				}

				if (String(oldValue) === String(updatedValue)) {
					return null
				}

				return `"${getField(field)}" changed from "${getMessage(oldValue)}" to "${getMessage(updatedValue)}"`
			})
			.filter(Boolean)
			.join(', ') || ''
	)
}
