/* global wp */

( function ( blocks, blockEditor, components, element, i18n, serverSideRender ) {
	const { registerBlockType } = blocks;
	const { InspectorControls, useBlockProps } = blockEditor;
	const { PanelBody, RangeControl, SelectControl, TextControl } = components;
	const { createElement: el, Fragment } = element;
	const { __ } = i18n;
	const ServerSideRender = serverSideRender;

	registerBlockType( 'stellar-tags/pay-button', {
		edit: function Edit( props ) {
			const { attributes, setAttributes } = props;
			const blockProps = useBlockProps( {
				className: 'stpb-editor-preview',
			} );

			return el(
				Fragment,
				null,
				el(
					InspectorControls,
					null,
					el(
						PanelBody,
						{
							title: __( 'Payment Details', 'stellar-tags-pay-button' ),
							initialOpen: true,
						},
						el( TextControl, {
							label: __( 'Stellar Tag', 'stellar-tags-pay-button' ),
							help: __( 'Recipient username (e.g. alice). Leave blank to use the default tag from Settings.', 'stellar-tags-pay-button' ),
							value: attributes.tag || '',
							onChange: ( value ) => setAttributes( { tag: value } ),
							placeholder: 'alice',
						} ),
						el( TextControl, {
							label: __( 'Amount (optional)', 'stellar-tags-pay-button' ),
							help: __( 'Positive number with up to 7 decimal places. Leave blank so the payer can choose an amount.', 'stellar-tags-pay-button' ),
							value: attributes.amount || '',
							onChange: ( value ) => setAttributes( { amount: value } ),
							placeholder: '10',
						} ),
						el( TextControl, {
							label: __( 'Button Label', 'stellar-tags-pay-button' ),
							help: __( 'Leave blank to use the default label from Settings.', 'stellar-tags-pay-button' ),
							value: attributes.label || '',
							onChange: ( value ) => setAttributes( { label: value } ),
							placeholder: __( 'Pay me with Stellar Tags', 'stellar-tags-pay-button' ),
						} ),
						el( TextControl, {
							label: __( 'Asset (optional)', 'stellar-tags-pay-button' ),
							help: __( 'XLM (default) or issued asset in CODE:G... format.', 'stellar-tags-pay-button' ),
							value: attributes.asset || '',
							onChange: ( value ) => setAttributes( { asset: value } ),
							placeholder: 'XLM',
						} ),
						el( TextControl, {
							label: __( 'Memo (optional)', 'stellar-tags-pay-button' ),
							value: attributes.memo || '',
							onChange: ( value ) => setAttributes( { memo: value } ),
						} ),
						el( SelectControl, {
							label: __( 'Memo Type', 'stellar-tags-pay-button' ),
							value: attributes.memoType || '',
							options: [
								{ label: __( 'Default (text)', 'stellar-tags-pay-button' ), value: '' },
								{ label: __( 'Text (up to 28 bytes)', 'stellar-tags-pay-button' ), value: 'text' },
								{ label: __( 'ID (unsigned 64-bit integer)', 'stellar-tags-pay-button' ), value: 'id' },
								{ label: __( 'Hash (64-character hex)', 'stellar-tags-pay-button' ), value: 'hash' },
							],
							onChange: ( value ) => setAttributes( { memoType: value } ),
						} )
					),
					el(
						PanelBody,
						{
							title: __( 'Display & QR Code', 'stellar-tags-pay-button' ),
							initialOpen: false,
						},
						el( SelectControl, {
							label: __( 'Button Theme', 'stellar-tags-pay-button' ),
							value: attributes.theme || '',
							options: [
								{ label: __( 'Use site default', 'stellar-tags-pay-button' ), value: '' },
								{ label: __( 'Dark', 'stellar-tags-pay-button' ), value: 'dark' },
								{ label: __( 'Blue', 'stellar-tags-pay-button' ), value: 'blue' },
								{ label: __( 'Light', 'stellar-tags-pay-button' ), value: 'light' },
								{ label: __( 'Outline', 'stellar-tags-pay-button' ), value: 'outline' },
							],
							onChange: ( value ) => setAttributes( { theme: value } ),
						} ),
						el( SelectControl, {
							label: __( 'Display QR Code', 'stellar-tags-pay-button' ),
							help: __( 'Generates a scannable SVG QR code on your server linking to the same payment URL.', 'stellar-tags-pay-button' ),
							value: attributes.showQr || '',
							options: [
								{ label: __( 'Use site default', 'stellar-tags-pay-button' ), value: '' },
								{ label: __( 'Show QR code', 'stellar-tags-pay-button' ), value: '1' },
								{ label: __( 'Hide QR code', 'stellar-tags-pay-button' ), value: '0' },
							],
							onChange: ( value ) => setAttributes( { showQr: value } ),
						} ),
						attributes.showQr !== '0'
							? el( RangeControl, {
								label: __( 'QR Code Size Override (px)', 'stellar-tags-pay-button' ),
								help: __( 'Reset to inherit the default QR size from Settings -> Stellar Tags.', 'stellar-tags-pay-button' ),
								value: attributes.qrSize > 0 ? attributes.qrSize : undefined,
								min: 128,
								max: 512,
								step: 8,
								allowReset: true,
								resetFallbackValue: 0,
								onChange: ( value ) => setAttributes( { qrSize: value || 0 } ),
							} )
							: null,
						el( SelectControl, {
							label: __( 'Open Checkout Link', 'stellar-tags-pay-button' ),
							value: attributes.newTab || '',
							options: [
								{ label: __( 'Use site default', 'stellar-tags-pay-button' ), value: '' },
								{ label: __( 'Open in a new tab', 'stellar-tags-pay-button' ), value: '1' },
								{ label: __( 'Open in the same tab', 'stellar-tags-pay-button' ), value: '0' },
							],
							onChange: ( value ) => setAttributes( { newTab: value } ),
						} ),
						el( TextControl, {
							label: __( 'Dashboard URL Override (optional)', 'stellar-tags-pay-button' ),
							help: __( 'Leave blank to use the Dashboard URL configured in Settings -> Stellar Tags.', 'stellar-tags-pay-button' ),
							value: attributes.dashboardUrl || '',
							onChange: ( value ) => setAttributes( { dashboardUrl: value } ),
							placeholder: 'https://stellar-tags.vercel.app',
						} )
					)
				),
				el(
					'div',
					blockProps,
					el( ServerSideRender, {
						block: 'stellar-tags/pay-button',
						attributes,
					} )
				)
			);
		},

		save: function Save() {
			return null;
		},
	} );
} )(
	wp.blocks,
	wp.blockEditor,
	wp.components,
	wp.element,
	wp.i18n,
	wp.serverSideRender
);
