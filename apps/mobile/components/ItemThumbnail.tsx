import React, { useState } from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import {
  getItemColorHint,
  isPlaceholderItemImage,
  resolveItemImageUrl,
} from '../lib/itemImages';

type ItemThumbnailProps = {
  imageUrl?: string | null;
  itemName: string;
  variant: 'card' | 'list';
  outOfStock?: boolean;
  showTrendingBadge?: boolean;
  onPress?: () => void;
};

export default function ItemThumbnail({
  imageUrl,
  itemName,
  variant,
  outOfStock = false,
  showTrendingBadge = false,
  onPress,
}: ItemThumbnailProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const resolvedUrl = resolveItemImageUrl(imageUrl, true);
  const showImage = Boolean(resolvedUrl) && failedUrl !== resolvedUrl;

  const isPlaceholder = isPlaceholderItemImage(imageUrl);
  const colorHint = isPlaceholder ? getItemColorHint(itemName) : null;
  const isWhiteSwatch = colorHint?.toLowerCase() === '#ffffff';

  const containerStyle = variant === 'card' ? styles.cardFrame : styles.listFrame;

  const inner = (
    <>
      {showImage && resolvedUrl ? (
        <Image
          source={{ uri: resolvedUrl }}
          resizeMode="contain"
          onError={() => setFailedUrl(resolvedUrl)}
          style={[styles.image, outOfStock && styles.imageOutOfStock]}
        />
      ) : (
        <View style={styles.fallbackCircle}>
          <Feather name="package" size={variant === 'card' ? 22 : 18} color="#7c65c9" />
        </View>
      )}

      {variant === 'card' && showTrendingBadge && (
        <View style={[styles.trendingBadge, outOfStock && styles.trendingBadgeOut]}>
          <Feather
            name={outOfStock ? 'slash' : 'trending-up'}
            size={13}
            color={outOfStock ? '#9ca3af' : '#ef4444'}
          />
        </View>
      )}

      {variant === 'card' && outOfStock && (
        <View style={styles.outOfStockBadge}>
          <Text style={styles.outOfStockBadgeText}>Habis Stok</Text>
        </View>
      )}

      {colorHint && (
        <View
          style={[
            styles.colorDot,
            { backgroundColor: colorHint },
            isWhiteSwatch && styles.colorDotWhite,
          ]}
        />
      )}
    </>
  );

  if (onPress) {
    return (
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`Lihat gambar ${itemName}`}
        style={containerStyle}
      >
        {inner}
      </TouchableOpacity>
    );
  }

  return <View style={containerStyle}>{inner}</View>;
}

const styles = StyleSheet.create({
  cardFrame: {
    width: '100%',
    height: 92,
    borderRadius: 14,
    backgroundColor: '#f6f4fb',
    borderWidth: 1,
    borderColor: '#ede9fe',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    marginBottom: 10,
    overflow: 'hidden',
    position: 'relative',
  },
  listFrame: {
    width: 64,
    height: 64,
    borderRadius: 14,
    backgroundColor: '#f6f4fb',
    borderWidth: 1,
    borderColor: '#ede9fe',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
    marginRight: 12,
    overflow: 'hidden',
    position: 'relative',
    alignSelf: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  imageOutOfStock: {
    opacity: 0.65,
  },
  fallbackCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#ede9fe',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trendingBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#fef2f2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trendingBadgeOut: {
    backgroundColor: '#f3f4f6',
  },
  outOfStockBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 7,
  },
  outOfStockBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#dc2626',
  },
  colorDot: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#ffffff',
  },
  colorDotWhite: {
    borderColor: '#cbd5e1',
  },
});
