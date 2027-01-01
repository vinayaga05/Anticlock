'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ShopDirectoryProductSchema, type ShopDirectoryProduct } from '@anticlock/contracts';
import { Icon } from '@/components/Icon';
import { ApiClientError, apiFetch } from '@/lib/api';
import { errorLabel, listingPath, type Kind, type Listing, type ListingDraft, type ListingFields, type Options } from './managementApi';
import styles from './management.module.css';

type Props = {
  kind: Kind;
  record?: Listing;
  draft?: ListingDraft;
  options?: Options;
  district?: string;
  canWrite: boolean;
  onClose: () => void;
  onSaved: (record: Listing) => void;
  onReload: () => void;
};

function value(form: FormData, field: string) {
  return String(form.get(field) ?? '').trim();
}

function optional(form: FormData, field: string) {
  return value(form, field) || null;
}

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={wide ? styles.wideField : undefined}>{label}{children}</label>;
}

function ProductFields({ product, index, remove }: {
  product: ShopDirectoryProduct | undefined;
  index: number;
  remove: () => void;
}) {
  const key = (field: string) => `product.${index}.${field}`;
  return (
    <section className={styles.productFields} aria-label={product?.name ?? 'New merchant product'}>
      <div className={styles.sectionHeader}>
        <h4>{product?.name || 'New merchant product'}</h4>
        <button type="button" className="btn secondary" onClick={remove}>Remove product</button>
      </div>
      <div className={styles.formGrid}>
        <Field label="Product name"><input name={key('name')} required maxLength={300} defaultValue={product?.name} /></Field>
        <Field label="Merchant product URL"><input name={key('url')} type="url" required maxLength={2000} defaultValue={product?.url} /></Field>
        <Field label="Product image URL"><input name={key('imageUrl')} type="url" maxLength={2000} defaultValue={product?.imageUrl} /></Field>
        <Field label="Listing checked on"><input name={key('checkedAt')} type="date" required defaultValue={product?.checkedAt} /></Field>
        <Field label="Verified price (₹)"><input name={key('price')} type="number" min="0.01" max="21474836.47" step="0.01" defaultValue={product?.price == null ? undefined : product.price.paise / 100} /></Field>
        <Field label="Price observed on"><input name={key('observedOn')} type="date" defaultValue={product?.price?.observedOn} /></Field>
        <Field label="Price variant"><input name={key('variant')} maxLength={80} defaultValue={product?.price?.variant} /></Field>
        <Field label="Unavailable on"><input name={key('unavailableOn')} type="date" defaultValue={product?.unavailableOn} /></Field>
      </div>
    </section>
  );
}

function parseProduct(form: FormData, index: number): ShopDirectoryProduct {
  const read = (field: string) => value(form, `product.${index}.${field}`);
  const price = read('price');
  const observedOn = read('observedOn');
  const variant = read('variant');
  const result = ShopDirectoryProductSchema.safeParse({
    name: read('name'),
    url: read('url'),
    imageUrl: read('imageUrl') || undefined,
    checkedAt: read('checkedAt'),
    unavailableOn: read('unavailableOn') || undefined,
    price: price || observedOn || variant ? {
      paise: Math.round(Number(price) * 100),
      observedOn,
      variant: variant || undefined,
    } : undefined,
  });
  if (!result.success) throw new Error('Check the merchant product URLs and dates. A verified price requires its observed date.');
  return result.data;
}

export function ListingEditor({ kind, record, draft, options, district, canWrite, onClose, onSaved, onReload }: Props) {
  const initial = record ?? draft;
  const [productRows, setProductRows] = useState(
    () => (initial?.merchantProducts ?? []).map((product, id) => ({ product, id })) as Array<{
      product: ShopDirectoryProduct | undefined;
      id: number;
    }>,
  );
  const nextProductId = useRef(productRows.length);
  const dialog = useRef<HTMLDialogElement>(null);
  const [draftChanged, setDraftChanged] = useState(false);
  const [productsChanged, setProductsChanged] = useState(false);
  const mutation = useMutation({
    mutationFn: (body: ListingDraft | Partial<ListingFields> & { version: string }) =>
      apiFetch<Listing>(listingPath(kind, record?.id), {
        method: record ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: onSaved,
  });
  const [validation, setValidation] = useState('');
  const isShop = kind === 'shop';
  const name = isShop ? 'shop' : 'service listing';
  const categories = [...(options?.categories ?? [])];
  for (const id of initial?.serviceCategoryIds ?? []) {
    if (!categories.some(option => option.value === id)) categories.push({ value: id, label: id });
  }
  const stale = mutation.error instanceof ApiClientError && mutation.error.status === 409;

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  function dismiss() {
    if (mutation.isPending) return;
    if (draftChanged && !window.confirm('Discard your unsaved changes?')) return;
    onClose();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || mutation.isPending) return;
    setValidation('');
    mutation.reset();
    const form = new FormData(event.currentTarget);
    const fields: ListingFields = {
      name: value(form, 'name'),
      category: value(form, 'category'),
      district: value(form, 'district'),
      city: optional(form, 'city'),
      locality: optional(form, 'locality'),
      ward: optional(form, 'ward'),
      address: optional(form, 'address'),
      latitude: optional(form, 'latitude') === null ? null : Number(value(form, 'latitude')),
      longitude: optional(form, 'longitude') === null ? null : Number(value(form, 'longitude')),
      phone: optional(form, 'phone'),
      email: optional(form, 'email'),
      website: optional(form, 'website'),
      openingHours: optional(form, 'openingHours'),
      sourceName: value(form, 'sourceName'),
      sourceUrl: value(form, 'sourceUrl'),
      license: optional(form, 'license'),
      visible: form.get('visible') === 'visible',
      ...(isShop
        ? { tamilName: optional(form, 'tamilName') }
        : { subcategory: optional(form, 'subcategory'), serviceCategoryIds: form.getAll('serviceCategoryIds').map(String) }),
    };
    if ((fields.latitude == null) !== (fields.longitude == null)) {
      setValidation('Enter both latitude and longitude, or leave both blank.');
      return;
    }
    if (isShop && productsChanged) {
      try {
        fields.merchantProducts = productRows.map(row => parseProduct(form, row.id));
      } catch (error) {
        setValidation(errorLabel(error));
        return;
      }
    }
    if (record) {
      const { sourceName: _sourceName, sourceUrl: _sourceUrl, license: _license, ...editable } = fields;
      const changes = Object.fromEntries(
        (Object.keys(editable) as (keyof typeof editable)[])
          .filter(field => (field !== 'district' || editable.district) &&
            JSON.stringify(editable[field]) !== JSON.stringify(record[field]))
          .map(field => [field, editable[field]]),
      );
      if (!Object.keys(changes).length) {
        setValidation('There are no changes to save.');
        return;
      }
      mutation.mutate({ ...changes, version: record.version });
    } else {
      mutation.mutate({ ...draft, ...fields });
    }
  }

  function addProduct() {
    setProductRows(rows => [...rows, { product: undefined, id: nextProductId.current++ }]);
    setProductsChanged(true);
    setDraftChanged(true);
  }

  function removeProduct(id: number) {
    setProductRows(rows => rows.filter(row => row.id !== id));
    setProductsChanged(true);
    setDraftChanged(true);
  }

  return (
    <dialog
      ref={dialog}
      className={styles.editor}
      aria-labelledby="listing-editor-title"
      onCancel={event => { event.preventDefault(); dismiss(); }}
    >
      <header className={styles.editorHeader}>
        <div>
          <h2 id="listing-editor-title">{record ? (canWrite ? `Edit ${name}` : 'Listing details') : `Add ${name}`}</h2>
          {initial && <span className="muted">{initial.name}</span>}
        </div>
        <button type="button" className="btn secondary" aria-label="Close listing editor" disabled={mutation.isPending} onClick={dismiss}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <form className={styles.editorForm} onSubmit={submit} onChange={() => setDraftChanged(true)}
        onInvalid={event => { const details = (event.target as HTMLElement).closest('details'); if (details) details.open = true; }}>
        <fieldset disabled={mutation.isPending || !canWrite}>
          <legend>Business details</legend>
          <div className={styles.formGrid}>
            <Field label="Business name"><input name="name" required maxLength={250} defaultValue={initial?.name} /></Field>
            {isShop && <Field label="Tamil name"><input name="tamilName" maxLength={250} defaultValue={initial?.tamilName ?? ''} /></Field>}
            <Field label={isShop ? 'Category' : 'Category label'}>
              <input name="category" required maxLength={250} defaultValue={initial?.category ?? ''} list={isShop ? 'editor-shop-categories' : undefined} />
            </Field>
            {isShop && <datalist id="editor-shop-categories">{categories.map(option => <option key={option.value} value={option.value} />)}</datalist>}
            {!isShop && <>
              <Field label="Specialty"><input name="subcategory" maxLength={250} defaultValue={initial?.subcategory ?? ''} /></Field>
              <Field label="Needs categories" wide>
                <select name="serviceCategoryIds" aria-label="Needs categories" multiple size={4} required={record?.serviceKind !== 'practice'} defaultValue={initial?.serviceCategoryIds ?? []}>
                  {categories.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </Field>
            </>}
            <Field label="Phone"><input type="tel" name="phone" maxLength={500} defaultValue={initial?.phone ?? ''} /></Field>
            <Field label="Email"><input inputMode="email" name="email" maxLength={500} defaultValue={initial?.email ?? ''} /></Field>
            <Field label="Business website"><input type="url" name="website" maxLength={2000} defaultValue={initial?.website ?? ''} /></Field>
            <Field label="Opening hours"><input name="openingHours" maxLength={500} defaultValue={initial?.openingHours ?? ''} /></Field>
          </div>
        </fieldset>
        <fieldset disabled={mutation.isPending || !canWrite}>
          <legend>Location</legend>
          <div className={styles.formGrid}>
            <Field label="District"><input name="district" list="editor-districts" required={!record || !!record.district} maxLength={100} defaultValue={record ? record.district ?? '' : draft?.district ?? district ?? ''} /></Field>
            <datalist id="editor-districts">{options?.districts.map(name => <option key={name} value={name} />)}</datalist>
            <Field label={isShop ? 'City' : 'Local body'}><input name="city" maxLength={250} defaultValue={initial?.city ?? ''} /></Field>
            <Field label="Locality"><input name="locality" maxLength={250} defaultValue={initial?.locality ?? ''} /></Field>
            <Field label="Ward"><input name="ward" maxLength={100} defaultValue={initial?.ward ?? ''} /></Field>
            <Field label="Address" wide><input name="address" maxLength={1000} defaultValue={initial?.address ?? ''} /></Field>
            <Field label="Latitude"><input name="latitude" type="number" min="-90" max="90" step="any" required={isShop} defaultValue={initial?.latitude ?? ''} /></Field>
            <Field label="Longitude"><input name="longitude" type="number" min="-180" max="180" step="any" required={isShop} defaultValue={initial?.longitude ?? ''} /></Field>
          </div>
        </fieldset>
        <fieldset disabled={mutation.isPending || !canWrite}>
          <legend>Source and visibility</legend>
          <div className={styles.formGrid}>
            <Field label="Source name"><input name="sourceName" required maxLength={250} readOnly={!!initial} defaultValue={initial?.sourceName} /></Field>
            <Field label="Source URL"><input name="sourceUrl" type="url" required maxLength={2000} readOnly={!!initial} defaultValue={initial?.sourceUrl} /></Field>
            <Field label="License or permission"><input name="license" maxLength={1000} required={!record} readOnly={!!initial} defaultValue={initial?.license ?? ''} /></Field>
            <Field label="Visibility">
              <select name="visible" aria-label="Visibility" defaultValue={initial?.visible ? 'visible' : 'hidden'}>
                <option value="hidden">Hidden from app</option>
                <option value="visible">Visible in app</option>
              </select>
            </Field>
          </div>
        </fieldset>
        {isShop && <fieldset disabled={mutation.isPending || !canWrite}>
          <legend>Merchant products ({productRows.length})</legend>
          <details className={styles.products} onChange={() => setProductsChanged(true)}>
            <summary>Manage products and verified merchant prices</summary>
            {productRows.map(row => (
              <ProductFields key={row.id} index={row.id} product={row.product} remove={() => removeProduct(row.id)} />
            ))}
            <button type="button" className="btn secondary" onClick={addProduct} disabled={productRows.length >= 100}>
              <Icon name="plus" size={16} /> Add product
            </button>
          </details>
        </fieldset>}
        {(validation || mutation.isError) && <p className="notice error" role="alert">{validation || errorLabel(mutation.error)}</p>}
        <footer className={styles.editorFooter}>
          <button type="button" className="btn secondary" disabled={mutation.isPending} onClick={dismiss}>{canWrite ? 'Cancel' : 'Close'}</button>
          {stale && record && <button type="button" className="btn secondary" onClick={() => {
            if (window.confirm('Reload the latest listing and discard your unsaved changes?')) onReload();
          }}>Reload listing</button>}
          {canWrite && <button type="submit" className="btn" disabled={mutation.isPending || (stale && !!record)}>
            <Icon name="check" size={16} />
            {mutation.isPending ? 'Saving…' : record ? 'Save changes' : 'Add listing'}
          </button>}
        </footer>
      </form>
    </dialog>
  );
}
