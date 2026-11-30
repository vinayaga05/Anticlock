'use client';
import { useState, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { Product, ProductCategory, MediaAsset, CreateProductRequest } from '@anticlock/contracts';
import { apiFetch } from '@/lib/api';
import { MediaPicker } from '@/components/media/MediaPicker';
import { Icon } from '@/components/Icon';
import { formatPrice } from '../products/productReview';
import styles from './catalog.module.css';

const slug = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
export function CatalogManager({ canWrite }: { canWrite: boolean }) {
  const qc = useQueryClient();
  const categories = useQuery({
    queryKey: ['admin', 'shop', 'categories'],
    queryFn: () => apiFetch<{ categories: ProductCategory[] }>('/admin/shop/categories'),
  });
  const products = useQuery({
    queryKey: ['admin', 'shop', 'catalog'],
    queryFn: () => apiFetch<{ products: Product[] }>('/admin/shop/products?catalogOnly=true&limit=100'),
  });
  const [name, setName] = useState('');
  const [categoryName, setCategoryName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [inventory, setInventory] = useState('0');
  const [status, setStatus] = useState<'draft' | 'published'>('draft');
  const [images, setImages] = useState<MediaAsset[]>([]);
  const [picker, setPicker] = useState(false);
  const [addingProduct, setAddingProduct] = useState(false);
  const [notice, setNotice] = useState('');
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['admin', 'shop'] });
  };
  const categorySave = useMutation({
    mutationFn: () =>
      apiFetch('/admin/shop/categories', {
        method: 'POST',
        body: JSON.stringify({
          name: categoryName.trim(),
          slug: slug(categoryName),
          status: 'published',
        }),
      }),
    onSuccess: () => {
      setCategoryName('');
      setNotice('Category published. It is available in the app after refresh.');
      invalidate();
    },
  });
  const productSave = useMutation({
    mutationFn: () => {
      const body: CreateProductRequest = {
        name: name.trim(),
        slug: `${slug(name) || 'product'}-${crypto.randomUUID().slice(0, 8)}`,
        categoryId,
        description: description.trim(),
        price: Math.round(Number(price) * 100),
        inventory: Number(inventory),
        status,
        imageIds: images.map((image) => image.id),
      };
      return apiFetch('/admin/shop/products', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      setName('');
      setDescription('');
      setPrice('');
      setInventory('0');
      setImages([]);
      setAddingProduct(false);
      setNotice(
        status === 'published'
          ? 'Product published. It is available in Shop after refresh.'
          : 'Draft saved. Publish it below when ready.',
      );
      invalidate();
    },
  });
  const update = useMutation({
    mutationFn: ({ path, status: next }: { path: string; status: string }) =>
      apiFetch(path, {
        method: 'PATCH',
        body: JSON.stringify({ status: next }),
      }),
    onMutate: () => setNotice(''),
    onSuccess: (_, { path, status: next }) => {
      const category = path.includes('/categories/');
      const subject = category ? 'Category' : 'Product';
      const destination = category ? 'the Shop category picker' : 'mobile Shop';
      setNotice(
        next === 'published'
          ? `${subject} published. It’s available in ${destination} after refresh.`
          : `${subject} moved to draft. It’s hidden from ${destination} after refresh.`,
      );
      invalidate();
    },
  });
  const error =
    categories.error || products.error || categorySave.error || productSave.error || update.error;
  const submitProduct = (event: FormEvent) => {
    event.preventDefault();
    setNotice('');
    productSave.mutate();
  };
  return (
    <div className={styles.sections}>
      {notice ? (
        <p className="notice success" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="notice error" role="alert">
          {(error as Error).message}
        </p>
      ) : null}
      <section className="card">
        <h2 className={styles.heading}>Categories</h2>
        {canWrite ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              categorySave.mutate();
            }}
            className={styles.categoryForm}
          >
            <div className="field">
              <label htmlFor="shop-category-name">Category name</label>
              <input
                id="shop-category-name"
                required
                maxLength={120}
                value={categoryName}
                onChange={(event) => setCategoryName(event.target.value)}
              />
            </div>
            <button className="btn secondary" disabled={categorySave.isPending || !slug(categoryName)}>
              <Icon name="plus" /> Add category
            </button>
          </form>
        ) : null}
        {categories.isLoading ? <p>Loading categories…</p> : null}
        {categories.isSuccess && !categories.data.categories.length ? (
          <p className="muted">No Shop categories.</p>
        ) : null}
        {categories.data?.categories.length ? (
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Shop categories">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Category</th>
                  <th scope="col">Status</th>
                  {canWrite ? <th scope="col">Visibility</th> : null}
                </tr>
              </thead>
              <tbody>
                {categories.data?.categories.map((category) => (
                  <tr key={category.id}>
                    <td>
                      <strong>{category.name}</strong>
                    </td>
                    <td>
                      <span className="badge">
                        {category.status === 'published'
                          ? 'Published'
                          : category.status === 'draft'
                          ? 'Draft'
                          : category.status}
                      </span>
                    </td>
                    {canWrite ? (
                      <td>
                        <button
                          type="button"
                          className="btn secondary small"
                          disabled={update.isPending}
                          aria-label={`${category.status === 'published' ? 'Unpublish' : 'Publish'} ${
                            category.name
                          }`}
                          onClick={() =>
                            update.mutate({
                              path: `/admin/shop/categories/${category.id}`,
                              status: category.status === 'published' ? 'draft' : 'published',
                            })
                          }
                        >
                          {category.status === 'published' ? 'Unpublish' : 'Publish'}
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
      {canWrite && addingProduct ? (
        <section className="card">
          <h2 className={styles.heading}>New catalog product</h2>
          <form onSubmit={submitProduct}>
            <fieldset disabled={productSave.isPending} className={styles.fields}>
              <div className="field">
                <label htmlFor="catalog-product-name">Product name</label>
                <input
                  id="catalog-product-name"
                  autoFocus
                  required
                  maxLength={200}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="catalog-product-description">Description</label>
                <textarea
                  id="catalog-product-description"
                  rows={3}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="catalog-product-category">Category</label>
                <select
                  id="catalog-product-category"
                  required
                  value={categoryId}
                  onChange={(event) => setCategoryId(event.target.value)}
                >
                  <option value="">Choose a published category</option>
                  {categories.data?.categories
                    .filter((c) => c.status === 'published')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="catalog-product-price">Price (₹)</label>
                <input
                  id="catalog-product-price"
                  type="number"
                  required
                  min="0.01"
                  step="0.01"
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="catalog-product-stock">Stock quantity</label>
                <input
                  id="catalog-product-stock"
                  type="number"
                  required
                  min="0"
                  step="1"
                  value={inventory}
                  onChange={(event) => setInventory(event.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="catalog-product-status">Status</label>
                <select
                  id="catalog-product-status"
                  value={status}
                  onChange={(event) => setStatus(event.target.value as typeof status)}
                >
                  <option value="draft">Draft</option>
                  <option value="published">Published in Shop</option>
                </select>
              </div>
            </fieldset>
            <fieldset disabled={productSave.isPending} className={styles.actions}>
              <div className="toolbar">
                {images.map((image) => (
                  <button
                    type="button"
                    className="btn secondary"
                    key={image.id}
                    onClick={() => setImages((value) => value.filter((i) => i.id !== image.id))}
                  >
                    Remove {image.originalFilename ?? 'image'}
                  </button>
                ))}
              </div>
              <button type="button" className="btn secondary" onClick={() => setPicker(true)}>
                Add product images
              </button>
              <p className="muted">The first image is the cover.</p>
              <div className="toolbar">
                <button type="button" className="btn secondary" onClick={() => setAddingProduct(false)}>
                  Cancel
                </button>
                <button
                  className="btn"
                  disabled={
                    productSave.isPending ||
                    !categoryId ||
                    !name.trim() ||
                    (status === 'published' && images.length === 0)
                  }
                >
                  {productSave.isPending
                    ? 'Saving…'
                    : status === 'published'
                    ? 'Publish product'
                    : 'Save draft'}
                </button>
              </div>
            </fieldset>
          </form>
        </section>
      ) : null}
      <section className="card">
        <div className="toolbar">
          <h2 className={styles.heading}>Catalog products</h2>
          {canWrite && !addingProduct ? (
            <button type="button" className="btn" onClick={() => setAddingProduct(true)}>
              <Icon name="plus" /> Add product
            </button>
          ) : null}
        </div>
        {products.isLoading ? <p>Loading products…</p> : null}
        {products.data?.products.length === 0 ? <p>No catalog products yet.</p> : null}
        {products.data?.products.length ? (
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Published and draft catalog products"
          >
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col">Price</th>
                  <th scope="col">Status</th>
                  {canWrite ? <th scope="col">Visibility</th> : null}
                </tr>
              </thead>
              <tbody>
                {products.data?.products.map((product) => (
                  <tr key={product.id}>
                    <td>
                      <strong>{product.name}</strong>
                    </td>
                    <td>{formatPrice(product.price)}</td>
                    <td>
                      <span className="badge">
                        {product.status === 'published'
                          ? 'Published'
                          : product.status === 'draft'
                          ? 'Draft'
                          : product.status}
                      </span>
                    </td>
                    {canWrite ? (
                      <td>
                        <button
                          type="button"
                          className="btn secondary small"
                          aria-label={`${product.status === 'published' ? 'Unpublish' : 'Publish'} ${
                            product.name
                          }`}
                          disabled={
                            update.isPending ||
                            (product.status !== 'published' && product.images.length === 0)
                          }
                          onClick={() =>
                            update.mutate({
                              path: `/admin/shop/products/${product.id}`,
                              status: product.status === 'published' ? 'draft' : 'published',
                            })
                          }
                        >
                          {product.status === 'published' ? 'Unpublish' : 'Publish'}
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
      <MediaPicker
        open={picker}
        onClose={() => setPicker(false)}
        kind="image"
        publicOnly
        multiple
        selectedIds={images.map((i) => i.id)}
        onSelect={(asset) =>
          setImages((value) =>
            value.some((i) => i.id === asset.id)
              ? value.filter((i) => i.id !== asset.id)
              : [...value, asset],
          )
        }
        onConfirm={() => setPicker(false)}
      />
    </div>
  );
}
