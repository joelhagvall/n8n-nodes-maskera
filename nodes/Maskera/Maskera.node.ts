import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { maskText, parseRestoreMap, restoreText } from './Maskera.utils';
import type { DetectionMode } from './Maskera.utils';

export class Maskera implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Maskera',
		name: 'maskera',
		icon: {
			light: 'file:maskera.svg',
			dark: 'file:maskera.dark.svg',
		},
		group: ['transform'],
		version: 1,
		usableAsTool: true,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Redact and restore Swedish PII locally',
		defaults: {
			name: 'Maskera',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Redact',
						value: 'redact',
						action: 'Redact PII from text',
						description: 'Replace detected personal data with stable placeholders',
					},
					{
						name: 'Restore',
						value: 'restore',
						action: 'Restore PII in text',
						description: 'Replace Maskera placeholders with their original values',
					},
				],
				default: 'redact',
			},
			{
				displayName: 'Text',
				name: 'sourceText',
				type: 'string',
				typeOptions: {
					rows: 5,
				},
				required: true,
				default: '',
				placeholder: 'Kundens personnummer är 19900101-2385',
				description: 'Text containing the personal data to redact',
				displayOptions: {
					show: {
						operation: ['redact'],
					},
				},
			},
			{
				displayName: 'Detection Mode',
				name: 'detectionMode',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Extended',
						value: 'extended',
						description: 'Also detect addresses, apartment numbers, and registration plates',
					},
					{
						name: 'Standard',
						value: 'standard',
						description: 'Use checksum-validated and high-confidence detectors',
					},
				],
				default: 'standard',
				description: 'Whether to include opt-in heuristic detectors',
				displayOptions: {
					show: {
						operation: ['redact'],
					},
				},
			},
			{
				displayName: 'Text',
				name: 'processedText',
				type: 'string',
				typeOptions: {
					rows: 5,
				},
				required: true,
				default: '',
				placeholder: 'Kontakta kunden på [EPOST_1]',
				description: 'Processed text containing Maskera placeholders',
				displayOptions: {
					show: {
						operation: ['restore'],
					},
				},
			},
			{
				displayName: 'Restore Map',
				name: 'restoreMap',
				type: 'json',
				required: true,
				default: '{}',
				description: 'Placeholder map returned by an earlier Maskera Redact operation',
				displayOptions: {
					show: {
						operation: ['restore'],
					},
				},
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			try {
				const operation = this.getNodeParameter('operation', itemIndex) as string;

				if (operation === 'redact') {
					const sourceText = this.getNodeParameter('sourceText', itemIndex) as string;
					const detectionMode = this.getNodeParameter('detectionMode', itemIndex) as DetectionMode;
					const result = maskText(sourceText, detectionMode);

					returnData.push({
						json: {
							maskedText: result.maskedText,
							restoreMap: result.restoreMap as IDataObject,
							detectionCount: result.detectionCount,
							detectedLabels: result.detectedLabels,
							redactions: result.redactions as unknown as IDataObject[],
						},
						pairedItem: { item: itemIndex },
					});
					continue;
				}

				if (operation === 'restore') {
					const processedText = this.getNodeParameter('processedText', itemIndex) as string;
					const restoreMapResult = parseRestoreMap(this.getNodeParameter('restoreMap', itemIndex));

					if (!restoreMapResult.ok) {
						throw new NodeOperationError(this.getNode(), restoreMapResult.error, { itemIndex });
					}

					const result = restoreText(processedText, restoreMapResult.map);

					returnData.push({
						json: {
							restoredText: result.restoredText,
							restoredPlaceholderCount: result.restoredPlaceholderCount,
						},
						pairedItem: { item: itemIndex },
					});
					continue;
				}

				throw new NodeOperationError(this.getNode(), `Unsupported operation: ${operation}`, {
					itemIndex,
				});
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);

				if (this.continueOnFail()) {
					returnData.push({
						json: { error: message },
						pairedItem: { item: itemIndex },
					});
					continue;
				}

				throw new NodeOperationError(this.getNode(), message, { itemIndex });
			}
		}

		return [returnData];
	}
}
